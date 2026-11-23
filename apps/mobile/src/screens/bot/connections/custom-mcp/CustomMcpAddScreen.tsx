// 添加自加 MCP server（ADR-0293 §1–§3 / ADR-0295 §6，SIGLA-2405）——overlay `/bot-mcp-add`，连接页 Add 段「Custom MCP server」进入。
// 只有所有者在这里手动添加，bot 没有添加 MCP 的能力。第一步：URL、认证（None / API key header / OAuth）；Continue 即探测（`initialize` +
// `tools/list`），失败在表单里报错、不保存。OAuth（SIGLA-2406）：先在系统认证会话里登录（同官方目录 connector 的交接与完成码），回来后
// Continue 才探测。第二步：逐 tool 复核 + 名字（slug）与备注，Save 即冻结，进连接详情。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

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

import { MOBILE_CONNECT_AUTH_PORT } from "../../../../platform/bot/connectAuthSession";
import {
  Button,
  Callout,
  Field,
  FieldError,
  FormScrollView,
  Header,
  Screen,
  Segmented,
  TextareaField,
} from "../../../../ui";
import { useBotOwnerSession } from "../../useBotOwnerSession";
import { useCustomMcpErrorText } from "./customMcpCopy";
import { CustomMcpToolCard } from "./CustomMcpToolCard";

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

export function CustomMcpAddScreen() {
  const { t } = useLingui();
  const session = useBotOwnerSession();
  const [form, setForm] = useState<ServerForm>({ url: "", auth: "none", header: "", key: "" });
  const [probed, setProbed] = useState<{
    readonly view: CustomMcpProbeView;
    readonly completion: OAuthCompletion | null;
  } | null>(null);
  // OAuth 的授权交接（SIGLA-2406）：整个添加流程共用一个，返回复核再回来也不重新授权
  const flow = useConnectConnector(session, MOBILE_CONNECT_AUTH_PORT);
  return (
    <Screen surface="grouped" underHeader testID="bot-mcp-add-screen">
      <Header title={probed === null ? t`Custom MCP server` : t`Review tools`} border={false} />
      {probed === null ? (
        <ServerStep
          form={form}
          setForm={setForm}
          flow={flow}
          onProbed={(view, completion) => setProbed({ view, completion })}
        />
      ) : (
        <ReviewStep
          form={form}
          probe={probed.view}
          completion={probed.completion}
          onBack={() => setProbed(null)}
        />
      )}
    </Screen>
  );
}

function ServerStep({
  form,
  setForm,
  flow,
  onProbed,
}: {
  readonly form: ServerForm;
  readonly setForm: (form: ServerForm) => void;
  readonly flow: ConnectFlow;
  readonly onProbed: (view: CustomMcpProbeView, completion: OAuthCompletion | null) => void;
}) {
  const { t } = useLingui();
  const session = useBotOwnerSession();
  const probe = useProbeCustomMcp(session);
  const errorText = useCustomMcpErrorText();
  const phase = flow.phase;
  // 授权回来的完成码只认这次填的 URL：改了 URL 就得重新授权
  const completion =
    flow.completion !== null && flow.completion.url === form.url.trim()
      ? { draftId: flow.completion.draftId, completionCode: flow.completion.completionCode }
      : null;
  const authorizing =
    form.auth === "oauth2" && (phase.kind === "starting" || phase.kind === "waiting");
  const ready =
    form.url.trim() !== "" &&
    (form.auth === "none" ||
      form.auth === "oauth2" ||
      (form.header.trim() !== "" && form.key !== ""));
  return (
    <FormScrollView
      contentInsetAdjustmentBehavior="automatic"
      className="flex-1"
      contentContainerClassName="gap-[16px] px-gutter pb-10 pt-[12px]"
    >
      <Text className="text-body text-text-3">
        {t`Connect a remote MCP server you trust. You’ll review every tool before your bots can use it.`}
      </Text>
      <Field
        testID="custom-mcp-url"
        label={t`Server URL`}
        mono={false}
        value={form.url}
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={(url) => setForm({ ...form, url })}
      />
      <Text className="text-label text-text-3">
        {t`Only the address’s origin is ever shown. If the URL contains a key, it’s stored encrypted like a password.`}
      </Text>
      <Segmented
        options={[
          { value: "none" as const, label: t`None` },
          { value: "api_key" as const, label: t`API key` },
          { value: "oauth2" as const, label: t`OAuth` },
        ]}
        value={form.auth}
        onChange={(auth) => setForm({ ...form, auth })}
        testID="custom-mcp-auth"
      />
      <Text className="text-label text-text-3">
        {t`Authentication can’t be changed later. To switch, remove the server and add it again.`}
      </Text>
      {form.auth === "api_key" && (
        <View className="gap-3">
          <Field
            testID="custom-mcp-header"
            label={t`Header name`}
            mono={false}
            value={form.header}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(header) => setForm({ ...form, header })}
          />
          <Field
            testID="custom-mcp-key"
            label={t`API key`}
            secure
            value={form.key}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(key) => setForm({ ...form, key })}
          />
        </View>
      )}
      {form.auth === "oauth2" && (
        <OAuthStatus flow={flow} signedIn={completion !== null} errorText={errorText} />
      )}
      {probe.isError && (
        <Callout tone="short" alert testID="custom-mcp-probe-error">
          {errorText(probe.error)}
        </Callout>
      )}
      <Button
        testID="custom-mcp-continue"
        disabled={!ready || authorizing}
        loading={probe.isPending || authorizing}
        onPress={() => {
          if (!ready || probe.isPending || authorizing) return;
          // OAuth：先登录（系统认证会话），回来后再点 Continue 才探测
          if (form.auth === "oauth2" && completion === null) {
            flow.connectCustomMcp(form.url.trim());
            return;
          }
          probe.mutate(requestOf(form, completion), {
            onSuccess: (view) => onProbed(view, completion),
          });
        }}
      >
        {form.auth === "oauth2" && completion === null ? t`Sign in` : t`Continue`}
      </Button>
    </FormScrollView>
  );
}

/** OAuth 登录的进度（SIGLA-2406）：等认证会话 / 已登录 / 失败原因。 */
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
      <Text className="text-body text-text-3" testID="custom-mcp-oauth-signed-in">
        {t`Signed in. Continue to review the server’s tools.`}
      </Text>
    );
  }
  if (phase.kind === "starting" || phase.kind === "waiting") {
    return (
      <Text className="text-body text-text-3" testID="custom-mcp-oauth-waiting">
        {t`Waiting for you to sign in…`}
      </Text>
    );
  }
  if (phase.kind === "failed") {
    return (
      <Callout tone="short" alert testID="custom-mcp-oauth-error">
        {flow.startError === null
          ? phase.reason === "denied"
            ? t`Sign-in was cancelled.`
            : t`Sign-in didn’t finish. Try again.`
          : errorText(flow.startError)}
      </Callout>
    );
  }
  return (
    <Text className="text-label text-text-3">
      {t`You’ll sign in with the server’s own sign-in page. Sigla stores the access it grants encrypted.`}
    </Text>
  );
}

function ReviewStep({
  form,
  probe,
  completion,
  onBack,
}: {
  readonly form: ServerForm;
  readonly probe: CustomMcpProbeView;
  readonly completion: OAuthCompletion | null;
  readonly onBack: () => void;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const session = useBotOwnerSession();
  const save = useSaveCustomMcp(session);
  const errorText = useCustomMcpErrorText();
  const [slug, setSlug] = useState(probe.suggestedSlug);
  const [note, setNote] = useState("");
  const [draft, setDraft] = useState<Readonly<Record<string, CustomMcpToolDraft>>>({});
  const slugValid = CUSTOM_MCP_SLUG_PATTERN.test(slug);
  const tooMany = enabledToolCount(probe.tools, draft) > probe.maxEnabledTools;
  return (
    <FormScrollView
      contentInsetAdjustmentBehavior="automatic"
      className="flex-1"
      contentContainerClassName="gap-[16px] px-gutter pb-10 pt-[12px]"
    >
      <Text className="text-body text-text-3" testID="custom-mcp-review-origin">
        {i18n._(
          msg({
            message: `${ph({ origin: probe.origin })} offers ${ph({ count: probe.tools.length })} tool(s). New tools start on Send: every call asks you first.`,
          }),
        )}
      </Text>
      {probe.authOrigin !== null && (
        <Text className="text-label text-text-3" testID="custom-mcp-review-auth-origin">
          {i18n._(msg({ message: `Sign-in by ${ph({ authOrigin: probe.authOrigin })}` }))}
        </Text>
      )}
      <Field
        testID="custom-mcp-slug"
        label={t`Name`}
        mono={false}
        value={slug}
        maxLength={24}
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={setSlug}
      />
      {!slugValid && <FieldError>{t`Use 1–24 lowercase letters, numbers or dashes.`}</FieldError>}
      <TextareaField
        testID="custom-mcp-note"
        label={t`Your note`}
        value={note}
        maxLength={CUSTOM_MCP_NOTE_MAX}
        footer={t`Bots find these tools by this note, not by the server’s own descriptions.`}
        onChangeText={(text) => setNote(text.replace(/\n/g, " "))}
      />
      {probe.tools.map((tool) => (
        <CustomMcpToolCard
          key={tool.remoteName}
          tool={{
            ...tool,
            name: customMcpToolNameFor(
              tool.name,
              probe.suggestedSlug,
              slugValid ? slug : probe.suggestedSlug,
            ),
          }}
          value={draft[tool.remoteName] ?? { enabled: tool.enabled, level: tool.level }}
          onChange={(next) => setDraft({ ...draft, [tool.remoteName]: next })}
        />
      ))}
      {tooMany && (
        <FieldError>
          {i18n._(msg({ message: `Enable at most ${ph({ max: probe.maxEnabledTools })} tools.` }))}
        </FieldError>
      )}
      {save.isError && (
        <Callout tone="short" alert testID="custom-mcp-save-error">
          {errorText(save.error)}
        </Callout>
      )}
      <Button
        testID="custom-mcp-save"
        disabled={!slugValid || tooMany}
        loading={save.isPending}
        onPress={() => {
          if (!slugValid || tooMany || save.isPending) return;
          save.mutate(
            {
              ...requestOf(form, completion),
              slug,
              ownerNote: note.trim(),
              snapshotHash: probe.snapshotHash,
              tools: toolSettingsDiff(probe.tools, draft),
            },
            {
              onSuccess: (connectionId) =>
                router.replace({
                  pathname: "/bot-connection",
                  params: { connection: connectionId },
                }),
            },
          );
        }}
      >
        {t`Save`}
      </Button>
      <Button variant="ghost" onPress={onBack}>
        {t`Back`}
      </Button>
    </FormScrollView>
  );
}
