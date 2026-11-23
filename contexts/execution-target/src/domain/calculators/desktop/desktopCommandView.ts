import type { DesktopCommandCard } from "../../tools/desktop/desktopCards";
import { commandOutputLines, type ComputerExecView } from "../computer/computerExecView";

// 桌面节点终端卡的读模型（SIGLA-2255，规格 `docs/bot/desktop-node.md` §10.6）：复用云电脑终端卡的同一份形状，三端壳只格式化。
// 超时用命令的时限；被停止按云电脑「Stopped · 3.1s」口径记成 exit 137；退出码非零默认展开。

/** 云电脑终端卡把「被停止」表示成 SIGKILL 的退出码。 */
const STOPPED_EXIT_CODE = 137;

export function desktopCommandExecView(
  card: DesktopCommandCard,
  output: string,
  toolCallId: string,
): ComputerExecView {
  const lines = commandOutputLines(output);
  const base = {
    toolCallId,
    command: card.command,
    environmentRebuilt: null,
    executionTarget: card.executionTarget,
    // 桌面节点不开连接代理（ADR-0300 §3）。
    connectorReads: [],
  } as const;
  if (card.status === "timeout")
    return {
      ...base,
      status: "timeout",
      timeoutSec: card.timeoutSec,
      lines,
      truncated: null,
      defaultOpen: true,
    };
  const exitCode = card.status === "stopped" ? STOPPED_EXIT_CODE : (card.exitCode ?? 1);
  return {
    ...base,
    status: "exited",
    exitCode,
    failed: exitCode !== 0,
    durationMs: card.durationMs,
    lines,
    truncated: null,
    defaultOpen: exitCode !== 0,
  };
}
