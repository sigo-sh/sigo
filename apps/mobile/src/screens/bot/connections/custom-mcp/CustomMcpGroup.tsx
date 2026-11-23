// 自加 MCP 连接详情的 Tools 一组（ADR-0293 §4 / ADR-0295 §4，SIGLA-2405；对齐 web `CustomMcpSection`）：只显示 origin；「Review tools」进
// `/bot-mcp-review`（改启用 / 级别 / 备注，不重新冻结），「Check for changes」进 diff 复核（确认即重新冻结）。待复核 / 超出档位停用时标出。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import type { BotOwnerSession } from "@sigla/bot";
import { useCustomMcpServer } from "@sigla/connectors";

import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { Callout, SettingsGroup, SettingsRow } from "../../../../ui";

export function CustomMcpGroup({
  session,
  connectionId,
}: {
  readonly session: BotOwnerSession | null | undefined;
  readonly connectionId: string;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const demand = useScreenDemand();
  const view = useCustomMcpServer(session, connectionId, demand).data;
  if (view === undefined) return null;
  const enabled = view.tools.filter((tool) => tool.enabled).length;
  return (
    <>
      {view.planLimited && (
        <Callout tone="warning" title={t`Paused`} testID="custom-mcp-plan-limited">
          {t`Your plan includes fewer custom MCP servers than you have. This one is paused until you upgrade or choose to keep it instead of another.`}
        </Callout>
      )}
      {view.status === "needs_review" && (
        <Callout tone="warning" title={t`Review needed`} testID="custom-mcp-needs-review">
          {view.pendingAuthOrigin === null
            ? t`This server changed its tools. Changed tools stay off until you review them.`
            : t`This server now signs in with a different service. Its tools stay off until you review the change.`}
        </Callout>
      )}
      <SettingsGroup
        caption={t`Tools`}
        {...(view.ownerNote === "" ? {} : { footer: view.ownerNote })}
      >
        <SettingsRow
          testID="custom-mcp-review"
          label={t`Review tools`}
          sub={i18n._(
            msg({ message: `${ph({ enabled })} of ${ph({ total: view.tools.length })} tools on` }),
          )}
          chevron
          accessibilityRole="button"
          onPress={() =>
            router.push({ pathname: "/bot-mcp-review", params: { connection: connectionId } })
          }
        />
        {view.authOrigin !== null && (
          <SettingsRow testID="custom-mcp-auth-origin" label={t`Sign-in`} value={view.authOrigin} />
        )}
        <SettingsRow
          testID="custom-mcp-refresh"
          label={t`Check for changes`}
          chevron
          accessibilityRole="button"
          last
          onPress={() =>
            router.push({
              pathname: "/bot-mcp-review",
              params: { connection: connectionId, mode: "diff" },
            })
          }
        />
      </SettingsGroup>
    </>
  );
}
