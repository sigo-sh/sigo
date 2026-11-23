// 桌面节点在 mobile 的共用文案（SIGLA-2261，msgid 与 web 对齐）：电脑的在线 / 最后在线、后台命令的状态行与「停止」。
// 线程里的后台命令卡与「电脑详情」的后台命令列表共用同一套（同 web `backgroundCommandCopy`）。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import {
  useStopDesktopCommand,
  type DesktopBackgroundDisplay,
  type DesktopBackgroundKilledReason,
  type DesktopNodeView,
} from "@sigla/execution-target";

import { notify } from "../../platform/feedback/feedback";

/** 「Get Sigla for Mac」的落地页（SIGLA-2264 定；与 web 同一链接）。 */
export const MAC_DOWNLOAD_URL = "https://sigla.pro/desktop";

/** 电脑的在线 / 最后在线文案（SIGLA-2245）：服务端算好在线与时刻，壳只格式化。 */
export function useNodePresence(): (node: DesktopNodeView) => string {
  const { t, i18n } = useLingui();
  return (node) => {
    if (node.online) return t`Online`;
    if (node.lastSeenAt === null) return t`Offline`;
    const at = i18n.date(new Date(node.lastSeenAt), { dateStyle: "medium", timeStyle: "short" });
    return i18n._(msg({ message: `Last online ${ph({ at })}` }));
  };
}

/** 停一条后台命令（收紧，不二次确认）：线程卡与电脑详情共用同一套反馈文案。 */
export function useStopBackgroundCommand(session: BotOwnerSession | null | undefined) {
  const { t } = useLingui();
  const stop = useStopDesktopCommand(session);
  const run = (nodeId: string, commandId: string) => {
    if (stop.isPending) return;
    stop.mutate(
      { nodeId, commandId },
      {
        onSuccess: () => notify(t`Stopping the command.`, "success"),
        onError: () =>
          notify(
            t`Couldn’t stop it. If the computer is offline, stop it from the computer.`,
            "error",
          ),
      },
    );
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
  // 用户手动停止时 `killedReason = "stopped"`：状态行已经写了「Stopped」，不再缀「· stopped」（SIGLA-2265）。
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
    const time = i18n.date(new Date(display.startedAt), { timeStyle: "short" });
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
