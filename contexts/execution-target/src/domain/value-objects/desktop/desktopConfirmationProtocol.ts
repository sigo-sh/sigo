import { isRecord } from "@sigla/shared-kernel/server";

import {
  DESKTOP_CONFIRMATION_SIDES,
  DESKTOP_CONFIRMATION_STATES,
  type DesktopConfirmationSide,
  type DesktopConfirmationState,
} from "../../tools/desktop/desktopCards";

// 动作确认的展示帧（`sigla_desktop_confirmation`，SIGLA-2246，规格 `docs/bot/desktop-node.md` §4.3）：
// 走线程 WS 的旁路（同 `sigla_computer_output` 的做法），只给人看、不进 transcript / 模型上下文。
// 节点报 `confirmation_status` → DO 转发这条帧 → 壳把对应 tool part 的确认卡从「等待确认」切到下一态。
// 断线重连不回放：最终态从线程快照里的 tool 结果来（`desktopCardsOf`）。
//
// 零运行时依赖：经 `/server` 门进 apps/bot、经 `.` 门进两壳。

export const DESKTOP_CONFIRMATION_FRAME = "sigla_desktop_confirmation";

export interface DesktopConfirmationFrame {
  readonly type: typeof DESKTOP_CONFIRMATION_FRAME;
  readonly toolCallId: string;
  readonly nodeId: string;
  readonly nodeName: string;
  readonly state: DesktopConfirmationState;
  readonly by: DesktopConfirmationSide | null;
  /** `by: "phone"` 时的审批手机名（DO 按镜像换）；其余 null。 */
  readonly byName: string | null;
}

export function desktopConfirmationFrameOf(
  frame: Omit<DesktopConfirmationFrame, "type">,
): DesktopConfirmationFrame {
  return { type: DESKTOP_CONFIRMATION_FRAME, ...frame };
}

/** 坏形状 / 未知状态 → null。 */
export function decodeDesktopConfirmationFrame(value: unknown): DesktopConfirmationFrame | null {
  if (!isRecord(value) || value["type"] !== DESKTOP_CONFIRMATION_FRAME) return null;
  const { toolCallId, nodeId, nodeName, state, by } = value;
  const byName = value["byName"] ?? null;
  if (byName !== null && typeof byName !== "string") return null;
  if (typeof toolCallId !== "string" || toolCallId === "") return null;
  if (typeof nodeId !== "string" || nodeId === "") return null;
  if (typeof nodeName !== "string" || nodeName === "") return null;
  if (!DESKTOP_CONFIRMATION_STATES.some((known) => known === state)) return null;
  if (by !== null && !DESKTOP_CONFIRMATION_SIDES.some((known) => known === by)) return null;
  return {
    type: DESKTOP_CONFIRMATION_FRAME,
    toolCallId,
    nodeId,
    nodeName,
    state: state as DesktopConfirmationState,
    by: by as DesktopConfirmationSide | null,
    byName,
  };
}

/** 节点 `confirmation_status` 的线上状态 → 卡片状态；`stopped` 不是卡片态（托盘停止随 `desktop_stopped` 错误卡）。 */
export function confirmationCardStateOf(
  state: "pending" | "allowed" | "denied" | "timeout" | "user_away" | "trusted" | "stopped",
): DesktopConfirmationState | null {
  switch (state) {
    case "stopped":
      return null;
    default:
      return state;
  }
}
