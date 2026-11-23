// 后台命令的状态文案（SIGLA-2256，ADR-0277 §8）：线程里的后台命令卡与「电脑详情」的后台命令列表共用。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import {
  useStopDesktopCommand,
  type DesktopBackgroundDisplay,
  type DesktopBackgroundKilledReason,
} from "@sigla/execution-target";
import { formatClockTime } from "@sigla/shared-kernel";
import { submitToast } from "@sigla/uikit/ui/submit-toast";

/** 停一条后台命令（收紧，不二次确认）：线程卡与电脑详情共用同一套 toast 文案。 */
export function useStopBackgroundCommand(session: BotOwnerSession | null) {
  const { t } = useLingui();
  const stop = useStopDesktopCommand(session);
  const run = (nodeId: string, commandId: string) => {
    if (stop.isPending) return;
    void submitToast({
      loading: t`Stopping…`,
      run: () => stop.mutateAsync({ nodeId, commandId }),
      resolve: () => ({ tone: "success", message: t`Stopping the command.` }),
      resolveError: () =>
        t`Couldn’t stop it. If the computer is offline, stop it from the computer.`,
    });
  };
  return { run, pending: stop.isPending };
}

/** 一行状态：运行中（开始时刻）/ 已结束（时长 · 退出码）/ 已停止（时长 · 原因）/ 状态不明。 */
export function useBackgroundStatusLine(): (display: DesktopBackgroundDisplay) => string {
  const { t, i18n } = useLingui();
  const duration = (ms: number | null) => {
    if (ms === null) return null;
    const minutes = Math.floor(ms / 60_000);
    if (minutes < 1) return t`under a minute`;
    const mins = i18n.number(minutes % 60);
    if (minutes < 60) return i18n._(msg({ message: `${ph({ mins })} min` }));
    const hours = i18n.number(Math.floor(minutes / 60));
    return i18n._(msg({ message: `${ph({ hours })} h ${ph({ mins })} min` }));
  };
  // 用户手动停止时 `killedReason = "stopped"`：状态行已经写了「Stopped」，不再缀「· stopped」（SIGLA-2264）。
  const reason = (value: DesktopBackgroundKilledReason | null): string | null => {
    switch (value) {
      case "stopped":
        return null;
      case "max_duration":
        return t`hit the 6-hour limit`;
      case "app_quit":
        return t`Sigla quit`;
      case "disabled":
        return t`computer turned off for Bot`;
      case "removed":
        return t`computer removed`;
      case "desktop_unavailable":
      case "capability_disabled":
        return t`paused by Sigla`;
      default:
        return null;
    }
  };
  return (display) => {
    const time = formatClockTime(Date.parse(display.startedAt), i18n.locale);
    const took = duration(display.durationMs);
    const code = String(display.exitCode ?? 0);
    const why = reason(display.killedReason);
    switch (display.phase) {
      case "running":
        return i18n._(msg({ message: `Running since ${ph({ time })}` }));
      case "exited":
        return took === null
          ? i18n._(msg({ message: `Finished · exit code ${ph({ code })}` }))
          : i18n._(msg({ message: `Finished after ${ph({ took })} · exit code ${ph({ code })}` }));
      case "stopped":
        if (why === null)
          return took === null
            ? t`Stopped`
            : i18n._(msg({ message: `Stopped after ${ph({ took })}` }));
        return took === null
          ? i18n._(msg({ message: `Stopped · ${ph({ why })}` }))
          : i18n._(msg({ message: `Stopped after ${ph({ took })} · ${ph({ why })}` }));
      case "unknown":
        return i18n._(msg({ message: `Started at ${ph({ time })}` }));
    }
  };
}
