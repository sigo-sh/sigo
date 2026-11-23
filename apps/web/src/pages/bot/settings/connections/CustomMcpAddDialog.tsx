// 添加自加 MCP server（ADR-0293 §1–§3 / ADR-0295 §6，SIGLA-2405）：只有所有者本人在这里手动添加，bot 没有添加 MCP 的能力。
// 第一步表单：URL、认证（None / API key header / OAuth；选 API key 时多出 header 名与值）；提交即探测（`initialize` + `tools/list`），失败在
// 表单里报错不保存。OAuth（SIGLA-2406）：先走授权（同官方目录 connector 的弹窗交接与完成码），授权回来后「Continue」才探测。第二步逐 tool
// 复核 + 名字（slug）与所有者备注，「Save」即冻结。认证方式添加后不可改，要换就删了重加。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import {
  useConnectConnector,
  useProbeCustomMcp,
  useSaveCustomMcp,
  type CustomMcpAuth,
  type CustomMcpProbeView,
  type CustomMcpToolDraft,
} from "@sigla/connectors";
import {
  CUSTOM_MCP_NOTE_MAX,
  CUSTOM_MCP_SLUG_PATTERN,
  customMcpToolNameFor,
  enabledToolCount,
  toolSettingsDiff,
} from "@sigla/connectors/shell";
import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import {
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "@sigla/uikit/ui/segmented-toggle-group";
import { Spinner } from "@sigla/uikit/ui/spinner";
import { Textarea } from "@sigla/uikit/ui/textarea";

import { shellAdapter } from "@/platform/shell-adapter/shellAdapter";

import { useCustomMcpErrorText } from "./customMcpCopy";
import { CustomMcpToolReview } from "./CustomMcpToolReview";

/** header 名的示例：协议字面量，不翻译。 */
const AUTHORIZATION_HEADER = "Authorization";

interface ServerForm {
  readonly url: string;
  readonly auth: CustomMcpAuth;
  readonly header: string;
  readonly key: string;
}

/** OAuth 授权回来的草稿与完成码（探测 / 保存带上，ADR-0302）。 */
interface OAuthCompletion {
  readonly draftId: string;
  readonly completionCode: string;
}

type ConnectFlow = ReturnType<typeof useConnectConnector>;

export function CustomMcpAddDialog({
  session,
  open,
  onOpenChange,
  onSaved,
}: {
  readonly session: BotOwnerSession;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSaved: (connectionId: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl" data-testid="custom-mcp-add-dialog">
        {open ? (
          <AddFlow session={session} onClose={() => onOpenChange(false)} onSaved={onSaved} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function AddFlow({
  session,
  onClose,
  onSaved,
}: {
  readonly session: BotOwnerSession;
  readonly onClose: () => void;
  readonly onSaved: (connectionId: string) => void;
}) {
  const [form, setForm] = useState<ServerForm>({ url: "", auth: "none", header: "", key: "" });
  const [probed, setProbed] = useState<{
    readonly view: CustomMcpProbeView;
    readonly completion: OAuthCompletion | null;
  } | null>(null);
  // OAuth 的授权交接（SIGLA-2406）：整个添加流程共用一个，返回复核再回来也不重新授权
  const flow = useConnectConnector(session, shellAdapter().connectAuth);
  const close = () => {
    if (flow.phase.kind !== "idle" && flow.phase.kind !== "failed") flow.cancel();
    onClose();
  };
  return probed === null ? (
    <ServerStep
      session={session}
      form={form}
      setForm={setForm}
      flow={flow}
      onProbed={(view, completion) => setProbed({ view, completion })}
      onClose={close}
    />
  ) : (
    <ReviewStep
      session={session}
      form={form}
      probe={probed.view}
      completion={probed.completion}
      onBack={() => setProbed(null)}
      onSaved={onSaved}
    />
  );
}

function requestOf(form: ServerForm, completion: OAuthCompletion | null) {
  switch (form.auth) {
    case "none":
      return { url: form.url.trim(), auth: form.auth };
    case "api_key":
      return { url: form.url.trim(), auth: form.auth, header: form.header.trim(), key: form.key };
    case "oauth2":
      return { url: form.url.trim(), auth: form.auth, ...completion };
  }
}

function ServerStep({
  session,
  form,
  setForm,
  flow,
  onProbed,
  onClose,
}: {
  readonly session: BotOwnerSession;
  readonly form: ServerForm;
  readonly setForm: (form: ServerForm) => void;
  readonly flow: ConnectFlow;
  readonly onProbed: (view: CustomMcpProbeView, completion: OAuthCompletion | null) => void;
  readonly onClose: () => void;
}) {
  const { t } = useLingui();
  const probe = useProbeCustomMcp(session);
  const errorText = useCustomMcpErrorText();
  const phase = flow.phase;
  // 授权回来的完成码只认这次填的 URL：改了 URL 就得重新授权
  const completion =
    flow.completion !== null && flow.completion.url === form.url.trim()
      ? { draftId: flow.completion.draftId, completionCode: flow.completion.completionCode }
      : null;
  const authorizing =
    form.auth === "oauth2" &&
    (phase.kind === "starting" || phase.kind === "waiting" || phase.kind === "blocked");
  const ready =
    form.url.trim() !== "" &&
    (form.auth === "none" ||
      form.auth === "oauth2" ||
      (form.header.trim() !== "" && form.key !== ""));
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready || probe.isPending || authorizing) return;
        // OAuth：先授权（同步段里开窗），授权回来后再点 Continue 才探测
        if (form.auth === "oauth2" && completion === null) {
          flow.connectCustomMcp(form.url.trim());
          return;
        }
        probe.mutate(requestOf(form, completion), {
          onSuccess: (view) => onProbed(view, completion),
        });
      }}
    >
      <DialogHeader>
        <DialogTitle>{t`Add a custom MCP server`}</DialogTitle>
        <DialogDescription>
          {t`Connect a remote MCP server you trust. You’ll review every tool before your bots can use it.`}
        </DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="custom-mcp-url">{t`Server URL`}</FieldLabel>
        <Input
          id="custom-mcp-url"
          data-testid="custom-mcp-url"
          value={form.url}
          placeholder="https://mcp.example.com/mcp"
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setForm({ ...form, url: event.target.value })}
        />
        <FieldDescription>
          {t`Only the address’s origin is ever shown. If the URL contains a key, it’s stored encrypted like a password.`}
        </FieldDescription>
      </Field>
      <Field>
        <FieldLabel>{t`Authentication`}</FieldLabel>
        <SegmentedToggleGroup
          type="single"
          value={form.auth}
          aria-label={t`Authentication`}
          data-testid="custom-mcp-auth"
          onValueChange={(value) => {
            if (value === "none" || value === "api_key" || value === "oauth2") {
              setForm({ ...form, auth: value });
            }
          }}
        >
          <SegmentedToggleGroupItem value="none" data-testid="custom-mcp-auth-none">
            {t`None`}
          </SegmentedToggleGroupItem>
          <SegmentedToggleGroupItem value="api_key" data-testid="custom-mcp-auth-api_key">
            {t`API key`}
          </SegmentedToggleGroupItem>
          <SegmentedToggleGroupItem value="oauth2" data-testid="custom-mcp-auth-oauth2">
            {t`OAuth`}
          </SegmentedToggleGroupItem>
        </SegmentedToggleGroup>
        <FieldDescription>{t`Authentication can’t be changed later. To switch, remove the server and add it again.`}</FieldDescription>
      </Field>
      {form.auth === "api_key" && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="custom-mcp-header">{t`Header name`}</FieldLabel>
            <Input
              id="custom-mcp-header"
              data-testid="custom-mcp-header"
              value={form.header}
              placeholder={AUTHORIZATION_HEADER}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setForm({ ...form, header: event.target.value })}
            />
            <FieldDescription>{t`Authorization (sent as Bearer) or a name starting with X-.`}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="custom-mcp-key">{t`API key`}</FieldLabel>
            <Input
              id="custom-mcp-key"
              data-testid="custom-mcp-key"
              type="password"
              value={form.key}
              autoComplete="off"
              onChange={(event) => setForm({ ...form, key: event.target.value })}
            />
          </Field>
        </div>
      )}
      {form.auth === "oauth2" && (
        <OAuthStatus flow={flow} signedIn={completion !== null} errorText={errorText} />
      )}
      {probe.isError && (
        <Alert variant="destructive" data-testid="custom-mcp-probe-error">
          <AlertDescription>{errorText(probe.error)}</AlertDescription>
        </Alert>
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          {t`Cancel`}
        </Button>
        <Button
          type="submit"
          data-testid="custom-mcp-continue"
          disabled={!ready || authorizing}
          loading={probe.isPending}
        >
          {form.auth === "oauth2" && completion === null ? t`Sign in` : t`Continue`}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * OAuth 授权的进度（SIGLA-2406）：等授权页 / 弹窗被拦再开 / 已登录（授权服务器的 origin 在复核页显示）/ 失败原因。授权服务器由 server
 * 自己声明，Sigla 只认它列出的那个。
 */
function OAuthStatus({
  flow,
  signedIn,
  errorText,
}: {
  readonly flow: ConnectFlow;
  readonly signedIn: boolean;
  readonly errorText: (error: unknown) => string;
}) {
  const { t } = useLingui();
  const phase = flow.phase;
  if (signedIn) {
    return (
      <p className="text-body text-muted-foreground" data-testid="custom-mcp-oauth-signed-in">
        {t`Signed in. Continue to review the server’s tools.`}
      </p>
    );
  }
  switch (phase.kind) {
    case "starting":
    case "waiting":
      return (
        <div
          className="text-body text-muted-foreground flex items-center gap-2"
          data-testid="custom-mcp-oauth-waiting"
        >
          <Spinner className="size-4" />
          {t`Waiting for you to sign in…`}
        </div>
      );
    case "blocked":
      return (
        <div className="flex flex-col items-start gap-3" data-testid="custom-mcp-oauth-blocked">
          <span className="text-body text-muted-foreground">
            {t`Your browser blocked the sign-in window.`}
          </span>
          <Button type="button" variant="secondary" onClick={flow.reopen}>
            {t`Open sign-in`}
          </Button>
        </div>
      );
    case "failed":
      return (
        <Alert variant="destructive" data-testid="custom-mcp-oauth-error">
          <AlertDescription>
            {flow.startError === null
              ? phase.reason === "denied"
                ? t`Sign-in was cancelled.`
                : t`Sign-in didn’t finish. Try again.`
              : errorText(flow.startError)}
          </AlertDescription>
        </Alert>
      );
    default:
      return (
        <p className="text-label text-muted-foreground">
          {t`You’ll sign in with the server’s own sign-in page. Sigla stores the access it grants encrypted.`}
        </p>
      );
  }
}

function ReviewStep({
  session,
  form,
  probe,
  completion,
  onBack,
  onSaved,
}: {
  readonly session: BotOwnerSession;
  readonly form: ServerForm;
  readonly probe: CustomMcpProbeView;
  readonly completion: OAuthCompletion | null;
  readonly onBack: () => void;
  readonly onSaved: (connectionId: string) => void;
}) {
  const { t, i18n } = useLingui();
  const save = useSaveCustomMcp(session);
  const errorText = useCustomMcpErrorText();
  const [slug, setSlug] = useState(probe.suggestedSlug);
  const [note, setNote] = useState("");
  const [draft, setDraft] = useState<Readonly<Record<string, CustomMcpToolDraft>>>({});
  const enabled = enabledToolCount(probe.tools, draft);
  const slugValid = CUSTOM_MCP_SLUG_PATTERN.test(slug);
  const tooMany = enabled > probe.maxEnabledTools;
  return (
    <form
      className="flex max-h-[80vh] flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!slugValid || tooMany || save.isPending) return;
        save.mutate(
          {
            ...requestOf(form, completion),
            slug,
            ownerNote: note.trim(),
            snapshotHash: probe.snapshotHash,
            tools: toolSettingsDiff(probe.tools, draft),
          },
          { onSuccess: onSaved },
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>{t`Review tools`}</DialogTitle>
        <DialogDescription data-testid="custom-mcp-review-origin">
          {i18n._(
            msg({
              message: `${ph({ origin: probe.origin })} offers ${ph({ count: probe.tools.length })} tool(s). New tools start on Send: every call asks you first.`,
            }),
          )}
          {probe.authOrigin !== null && (
            <span className="block" data-testid="custom-mcp-review-auth-origin">
              {i18n._(msg({ message: `Sign-in by ${ph({ authOrigin: probe.authOrigin })}` }))}
            </span>
          )}
        </DialogDescription>
      </DialogHeader>
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto pr-1">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={!slugValid}>
            <FieldLabel htmlFor="custom-mcp-slug">{t`Name`}</FieldLabel>
            <Input
              id="custom-mcp-slug"
              data-testid="custom-mcp-slug"
              value={slug}
              maxLength={24}
              autoComplete="off"
              onChange={(event) => setSlug(event.target.value)}
            />
            <FieldDescription>
              {i18n._(msg({ message: `Tools are named mcp_${ph({ slug })}__…` }))}
            </FieldDescription>
            {!slugValid && (
              <FieldError>{t`Use 1–24 lowercase letters, numbers or dashes.`}</FieldError>
            )}
          </Field>
          <Field>
            <FieldLabel htmlFor="custom-mcp-note">{t`Your note`}</FieldLabel>
            <Textarea
              id="custom-mcp-note"
              data-testid="custom-mcp-note"
              value={note}
              maxLength={CUSTOM_MCP_NOTE_MAX}
              rows={2}
              onChange={(event) => setNote(event.target.value.replace(/\n/g, " "))}
            />
            <FieldDescription>{t`Bots find these tools by this note, not by the server’s own descriptions.`}</FieldDescription>
          </Field>
        </div>
        <CustomMcpToolReview
          tools={probe.tools.map((tool) => ({
            ...tool,
            name: customMcpToolNameFor(
              tool.name,
              probe.suggestedSlug,
              slugValid ? slug : probe.suggestedSlug,
            ),
          }))}
          draft={draft}
          onChange={(remoteName, next) => setDraft({ ...draft, [remoteName]: next })}
        />
      </div>
      {tooMany && (
        <Alert variant="destructive">
          <AlertDescription>
            {i18n._(
              msg({ message: `Enable at most ${ph({ max: probe.maxEnabledTools })} tools.` }),
            )}
          </AlertDescription>
        </Alert>
      )}
      {save.isError && (
        <Alert variant="destructive" data-testid="custom-mcp-save-error">
          <AlertDescription>{errorText(save.error)}</AlertDescription>
        </Alert>
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onBack}>
          {t`Back`}
        </Button>
        <Button
          type="submit"
          data-testid="custom-mcp-save"
          disabled={!slugValid || tooMany}
          loading={save.isPending}
        >
          {t`Save`}
        </Button>
      </DialogFooter>
    </form>
  );
}
