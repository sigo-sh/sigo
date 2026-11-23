// 某个 bot 对某个连接的级别（ADR-0295 §4 web：Off / Read / Write 分段控件）。连接详情与 Inspector 的 Connections 小节共用同一个
// 控件、同一份数据：降级乐观改、失败回滚；升级等服务端落了才变，等待中停用控件。连接缺写 scope 时点 Write 就地补授权（ADR-0290 §4，
// 同一套弹窗交接，点击的同步段里先开窗）：回调成功才落 Write，取消 / 失败保持原级别。
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import { useConnectConnector, useSetConnectionGrant, type GrantLevel } from "@sigla/connectors";
import { GRANT_LEVELS, isGrantLevel } from "@sigla/connectors/shell";
import { Button } from "@sigla/uikit/ui/button";
import {
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "@sigla/uikit/ui/segmented-toggle-group";
import { toast } from "@sigla/uikit/ui/sonner";
import { Spinner } from "@sigla/uikit/ui/spinner";

import { shellAdapter } from "@/platform/shell-adapter/shellAdapter";

const GRANT_LEVEL_LABELS = {
  off: msg({ message: "Off", context: "toggle-state" }),
  read: msg`Read`,
  write: msg`Write`,
} as const;

export function GrantControl({
  session,
  connectionId,
  connectorId,
  botId,
  level,
  writable,
  writeAuthorized,
  label,
}: {
  readonly session: BotOwnerSession;
  readonly connectionId: string;
  readonly connectorId: string;
  readonly botId: string;
  readonly level: GrantLevel;
  /** connector 有没有写 tool：没有时只给 Off / Read（ADR-0295 §4）。 */
  readonly writable: boolean;
  /** 连接已授予的 scope 够不够开写：不够时设 Write 要就地补授权。 */
  readonly writeAuthorized: boolean;
  /** 无障碍名：「<bot> access to <connection>」。 */
  readonly label: string;
}) {
  const { t, i18n } = useLingui();
  const { setGrant, pendingUpgrade } = useSetConnectionGrant(session);
  const port = shellAdapter().connectAuth;
  const flow = useConnectConnector(session, port, {
    onConnected: () => toast.success(t`Write access is on.`),
  });
  const { phase } = flow;
  const upgradingHere =
    flow.upgrading?.connectionId === connectionId && flow.upgrading.botId === botId;
  const authorizing =
    upgradingHere &&
    (phase.kind === "starting" || phase.kind === "waiting" || phase.kind === "blocked");
  const waiting =
    authorizing ||
    (pendingUpgrade !== undefined &&
      pendingUpgrade.connectionId === connectionId &&
      pendingUpgrade.botId === botId);
  const failed = upgradingHere && phase.kind === "failed" ? phase.reason : null;
  const change = (value: string) => {
    if (!isGrantLevel(value) || value === level) return;
    // 缺写 scope：同一套交接就地补授权（同步开窗，避开弹窗拦截）。
    if (value === "write" && !writeAuthorized) {
      flow.upgrade(connectorId, connectionId, botId);
      return;
    }
    setGrant(
      { connectionId, botId, level: value },
      { onError: () => toast.error(t`Couldn’t change this bot’s access. Please try again.`) },
    );
  };
  return (
    <div className="flex flex-col items-end gap-1.5">
      <SegmentedToggleGroup
        type="single"
        value={level}
        onValueChange={change}
        disabled={waiting}
        aria-label={label}
        data-testid={`grant-${connectionId}-${botId}`}
      >
        {GRANT_LEVELS.filter((option) => writable || option !== "write").map((option) => (
          <SegmentedToggleGroupItem
            key={option}
            value={option}
            data-testid={`grant-${connectionId}-${botId}-${option}`}
          >
            {i18n._(GRANT_LEVEL_LABELS[option])}
          </SegmentedToggleGroupItem>
        ))}
      </SegmentedToggleGroup>
      {failed !== null && (
        <span
          className="text-label text-destructive"
          role="alert"
          data-testid={`grant-${connectionId}-${botId}-upgrade-error`}
        >
          {failed === "denied"
            ? t`Write access wasn’t granted. This bot keeps its current access.`
            : t`Couldn’t turn on write access. Please try again.`}
        </span>
      )}
      {authorizing && (
        <div
          className="flex flex-wrap items-center justify-end gap-2"
          data-testid={`grant-${connectionId}-${botId}-authorizing`}
        >
          <span className="text-label text-muted-foreground flex items-center gap-1.5">
            <Spinner className="size-3.5" />
            {t`Waiting for permission…`}
          </span>
          {(phase.kind === "blocked" || port.kind === "external") && phase.kind !== "starting" && (
            <Button size="small" variant="secondary" onClick={flow.reopen}>
              {t`Open sign-in`}
            </Button>
          )}
          <Button size="small" variant="ghost" onClick={flow.cancel}>
            {t`Cancel`}
          </Button>
        </div>
      )}
    </div>
  );
}
