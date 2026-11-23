// 自加 MCP 连接的详情一节（ADR-0293 §4 / ADR-0295 §4 / §6，SIGLA-2405）：只显示 origin；「Review tools」打开复核对话框（改启用 / 级别 /
// 备注，不重新冻结）；「Check for changes」重新探测出 diff（New 默认关、Changed 级别重置为 Send、Removed 列出），确认即重新冻结。server
// 改了 tool 时状态是「Review needed」，变了的 tool 在复核前不可用。超出档位停用时标出。OAuth 的 server（SIGLA-2406）显示授权服务器的
// origin；重新授权时授权服务器换了 → 视同 server 变更，整台 server 复核前不可用，diff 里列出新旧 origin。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import {
  useCustomMcpServer,
  useRefreezeCustomMcp,
  useRefreshCustomMcp,
  useUpdateCustomMcp,
  type ConnectionView,
  type CustomMcpRefreshView,
  type CustomMcpServerView,
  type CustomMcpToolDraft,
} from "@sigla/connectors";
import { CUSTOM_MCP_NOTE_MAX, enabledToolCount, toolSettingsDiff } from "@sigla/connectors/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { SettingsGroup, SettingsRow, SettingsSection } from "@sigla/uikit";
import { Alert, AlertDescription, AlertTitle } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@sigla/uikit/ui/field";
import { Textarea } from "@sigla/uikit/ui/textarea";

import { useCustomMcpErrorText } from "./customMcpCopy";
import { CustomMcpToolReview } from "./CustomMcpToolReview";

export function CustomMcpSection({
  session,
  connection,
}: {
  readonly session: BotOwnerSession;
  readonly connection: ConnectionView;
}) {
  const { t, i18n } = useLingui();
  const server = useCustomMcpServer(session, connection.connectionId, ACTIVE_MARKET_DATA_DEMAND);
  const refresh = useRefreshCustomMcp(session, connection.connectionId);
  const errorText = useCustomMcpErrorText();
  const [reviewing, setReviewing] = useState(false);
  const [diff, setDiff] = useState<CustomMcpRefreshView | null>(null);
  const view = server.data;
  if (view === undefined) return null;
  const enabled = view.tools.filter((tool) => tool.enabled).length;
  return (
    <SettingsSection title={t`Tools`} data-testid="custom-mcp-section">
      {view.planLimited && (
        <Alert variant="destructive" data-testid="custom-mcp-plan-limited">
          <AlertTitle>{t`Paused`}</AlertTitle>
          <AlertDescription>
            {t`Your plan includes fewer custom MCP servers than you have. This one is paused until you upgrade or choose to keep it instead of another.`}
          </AlertDescription>
        </Alert>
      )}
      {view.status === "needs_review" && (
        <Alert variant="destructive" data-testid="custom-mcp-needs-review">
          <AlertTitle>{t`Review needed`}</AlertTitle>
          <AlertDescription>
            {view.pendingAuthOrigin === null
              ? t`This server changed its tools. Changed tools stay off until you review them.`
              : t`This server now signs in with a different service. Its tools stay off until you review the change.`}
          </AlertDescription>
        </Alert>
      )}
      <SettingsGroup>
        <SettingsRow
          label={t`Custom MCP server`}
          description={
            <span data-testid="custom-mcp-summary">
              {`${view.origin} · `}
              {i18n._(
                msg({
                  message: `${ph({ enabled })} of ${ph({ total: view.tools.length })} tools on`,
                }),
              )}
            </span>
          }
        >
          <Button
            variant="outline"
            size="small"
            data-testid="custom-mcp-review"
            onClick={() => setReviewing(true)}
          >
            {t`Review tools`}
          </Button>
          <Button
            variant="outline"
            size="small"
            data-testid="custom-mcp-refresh"
            loading={refresh.isPending}
            onClick={() => refresh.mutate(undefined, { onSuccess: setDiff })}
          >
            {t`Check for changes`}
          </Button>
        </SettingsRow>
        {view.authOrigin !== null && (
          <SettingsRow
            label={t`Sign-in`}
            description={<span data-testid="custom-mcp-auth-origin">{view.authOrigin}</span>}
          />
        )}
        {view.ownerNote !== "" && <SettingsRow label={t`Your note`} description={view.ownerNote} />}
      </SettingsGroup>
      {refresh.isError && (
        <p className="text-destructive text-label" role="alert">
          {errorText(refresh.error)}
        </p>
      )}
      <Dialog open={reviewing} onOpenChange={setReviewing}>
        <DialogContent size="xl" data-testid="custom-mcp-review-dialog">
          {reviewing ? (
            <OverlayForm session={session} view={view} onDone={() => setReviewing(false)} />
          ) : null}
        </DialogContent>
      </Dialog>
      <Dialog open={diff !== null} onOpenChange={(open) => !open && setDiff(null)}>
        <DialogContent size="xl" data-testid="custom-mcp-diff-dialog">
          {diff !== null ? (
            <DiffForm
              session={session}
              connectionId={connection.connectionId}
              diff={diff}
              onDone={() => setDiff(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </SettingsSection>
  );
}

function OverlayForm({
  session,
  view,
  onDone,
}: {
  readonly session: BotOwnerSession;
  readonly view: CustomMcpServerView;
  readonly onDone: () => void;
}) {
  const { t, i18n } = useLingui();
  const update = useUpdateCustomMcp(session, view.connectionId);
  const errorText = useCustomMcpErrorText();
  const [note, setNote] = useState(view.ownerNote);
  const [draft, setDraft] = useState<Readonly<Record<string, CustomMcpToolDraft>>>({});
  const tooMany = enabledToolCount(view.tools, draft) > view.maxEnabledTools;
  return (
    <form
      className="flex max-h-[80vh] flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (tooMany || update.isPending) return;
        update.mutate(
          { ownerNote: note.trim(), tools: toolSettingsDiff(view.tools, draft) },
          { onSuccess: onDone },
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>{t`Review tools`}</DialogTitle>
        <DialogDescription>
          {i18n._(
            msg({
              message: `Changes apply to every bot with access to ${ph({ origin: view.origin })}. Lowering a tool’s level can only be done here.`,
            }),
          )}
        </DialogDescription>
      </DialogHeader>
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto pr-1">
        <Field>
          <FieldLabel htmlFor="custom-mcp-review-note">{t`Your note`}</FieldLabel>
          <Textarea
            id="custom-mcp-review-note"
            value={note}
            maxLength={CUSTOM_MCP_NOTE_MAX}
            rows={2}
            onChange={(event) => setNote(event.target.value.replace(/\n/g, " "))}
          />
          <FieldDescription>{t`Bots find these tools by this note, not by the server’s own descriptions.`}</FieldDescription>
        </Field>
        <CustomMcpToolReview
          tools={view.tools}
          draft={draft}
          onChange={(remoteName, next) => setDraft({ ...draft, [remoteName]: next })}
        />
      </div>
      {(tooMany || update.isError) && (
        <Alert variant="destructive">
          <AlertDescription>
            {tooMany
              ? i18n._(
                  msg({ message: `Enable at most ${ph({ max: view.maxEnabledTools })} tools.` }),
                )
              : errorText(update.error)}
          </AlertDescription>
        </Alert>
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t`Cancel`}
        </Button>
        <Button
          type="submit"
          data-testid="custom-mcp-review-save"
          disabled={tooMany}
          loading={update.isPending}
        >
          {t`Save`}
        </Button>
      </DialogFooter>
    </form>
  );
}

function DiffForm({
  session,
  connectionId,
  diff,
  onDone,
}: {
  readonly session: BotOwnerSession;
  readonly connectionId: string;
  readonly diff: CustomMcpRefreshView;
  readonly onDone: () => void;
}) {
  const { t, i18n } = useLingui();
  const refreeze = useRefreezeCustomMcp(session, connectionId);
  const errorText = useCustomMcpErrorText();
  const [draft, setDraft] = useState<Readonly<Record<string, CustomMcpToolDraft>>>({});
  const changes = diff.tools.filter((tool) => tool.change !== "unchanged");
  const tooMany = enabledToolCount(diff.tools, draft) > diff.maxEnabledTools;
  return (
    <form
      className="flex max-h-[80vh] flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (tooMany || refreeze.isPending) return;
        refreeze.mutate(
          { snapshotHash: diff.snapshotHash, tools: toolSettingsDiff(diff.tools, draft) },
          { onSuccess: onDone },
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>{t`Review changes`}</DialogTitle>
        <DialogDescription>
          {changes.length === 0 && diff.removed.length === 0 && diff.authOriginChange === null
            ? t`Nothing changed on this server.`
            : t`New tools start off. Changed tools are reset to Send.`}
        </DialogDescription>
      </DialogHeader>
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto pr-1">
        {diff.authOriginChange !== null && (
          <Alert data-testid="custom-mcp-auth-origin-change">
            <AlertTitle>{t`Sign-in service changed`}</AlertTitle>
            <AlertDescription>
              {i18n._(
                msg({
                  message: `From ${ph({ from: diff.authOriginChange.from ?? "—" })} to ${ph({ to: diff.authOriginChange.to })}. Confirm only if you trust the new service.`,
                }),
              )}
            </AlertDescription>
          </Alert>
        )}
        {changes.length > 0 && (
          <CustomMcpToolReview
            tools={changes}
            draft={draft}
            onChange={(remoteName, next) => setDraft({ ...draft, [remoteName]: next })}
          />
        )}
        {diff.removed.length > 0 && (
          <div className="flex flex-col gap-1" data-testid="custom-mcp-removed">
            <span className="text-label text-muted-foreground">{t`Removed`}</span>
            {diff.removed.map((tool) => (
              <span key={tool.remoteName} className="text-body font-mono line-through">
                {tool.name}
              </span>
            ))}
          </div>
        )}
      </div>
      {(tooMany || refreeze.isError) && (
        <Alert variant="destructive">
          <AlertDescription>
            {tooMany
              ? i18n._(
                  msg({ message: `Enable at most ${ph({ max: diff.maxEnabledTools })} tools.` }),
                )
              : errorText(refreeze.error)}
          </AlertDescription>
        </Alert>
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t`Cancel`}
        </Button>
        <Button
          type="submit"
          data-testid="custom-mcp-diff-save"
          disabled={tooMany}
          loading={refreeze.isPending}
        >
          {t`Confirm`}
        </Button>
      </DialogFooter>
    </form>
  );
}
