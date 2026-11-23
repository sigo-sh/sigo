import { isRecord } from "@sigla/shared-kernel/server";

// 云电脑实时尾部输出的线上契约（SIGLA-2197，ADR-0257 §4）：复用线程 WS 连接，只给人看、不进模型。
//
// - 通道复用线程连接：鉴权、票据、暂停 / 会话复验全按线程那一套，不再开第二条 WS、不做第二套鉴权；帧只发给该 bot 且会话在效的
//   连接（`BotOwner.computerOutput`），而 `BotComputer` 按所有者命名，别的所有者根本连不到这台机器。
// - 帧是纯展示：不进 Think transcript、不进下一轮模型上下文；断线重连靠线程快照里的最终 tool 结果回到最终态。
// - `seq` 每条工具调用单独从 0 递增，客户端按它去重 / 丢弃迟到的帧（RPC 不保证跨调用顺序时最多丢一小段尾巴，最终态仍以线程为准）。
//
// 零运行时依赖：本文件经 `.` 门进两壳、经 `/server` 门进 apps/bot。

/** 实时输出帧（`sigla_computer_output`）：`chunk` 是增量文本（stdout + stderr 按到达顺序合并）。 */
export const COMPUTER_OUTPUT_FRAME = "sigla_computer_output";

/** 单帧文本上限：服务端聚合后只发尾部（客户端只显示最后几行，超出部分留着也没人看）。 */
export const COMPUTER_LIVE_FRAME_MAX_CHARS = 4_000;

/** 客户端每条工具调用保留的尾部文本上限（固定几行的展示足够，防止长命令把内存撑大）。 */
export const COMPUTER_LIVE_TAIL_MAX_CHARS = 8_000;

export interface ComputerOutputChunk {
  readonly toolCallId: string;
  readonly seq: number;
  /** 本次增量文本（≤ {@link COMPUTER_LIVE_FRAME_MAX_CHARS}）。 */
  readonly chunk: string;
}

export interface ComputerOutputFrame extends ComputerOutputChunk {
  readonly type: typeof COMPUTER_OUTPUT_FRAME;
}

export function computerOutputFrameOf(chunk: ComputerOutputChunk): ComputerOutputFrame {
  return { type: COMPUTER_OUTPUT_FRAME, ...chunk };
}

/** 坏形状（缺 toolCallId / seq 不是非负整数 / chunk 不是字符串）→ null。 */
export function decodeComputerOutputFrame(value: unknown): ComputerOutputFrame | null {
  if (!isRecord(value) || value["type"] !== COMPUTER_OUTPUT_FRAME) return null;
  const { toolCallId, seq, chunk } = value;
  if (typeof toolCallId !== "string" || toolCallId === "") return null;
  if (typeof seq !== "number" || !Number.isInteger(seq) || seq < 0) return null;
  if (typeof chunk !== "string" || chunk === "") return null;
  return { type: COMPUTER_OUTPUT_FRAME, toolCallId, seq, chunk };
}

// ── 云电脑状态行（SIGLA-2199，规格 §9.1）──────────────────────────────────────────────────────────────────────

/**
 * 机器状态帧（`sigla_computer_status`）：同一所有者的 bot 共用一台电脑，状态变化发给所有者全部在连的线程连接；连上时补发一次当前
 * 状态。纯展示：不进 transcript / 模型上下文。`starting` 只在冷启动超过 ~2 s 时发（待机恢复 < 1 s 不闪）。`none` = 所有者重置了
 * 云电脑（ADR-0254 §7）：线程里的「待机」状态行随之撤掉。
 */
export const COMPUTER_STATUS_FRAME = "sigla_computer_status";

export const COMPUTER_STATUSES = ["starting", "running", "standby", "none"] as const;
export type ComputerMachineStatus = (typeof COMPUTER_STATUSES)[number];

export interface ComputerStatusFrame {
  readonly type: typeof COMPUTER_STATUS_FRAME;
  readonly status: ComputerMachineStatus;
}

export function computerStatusFrameOf(status: ComputerMachineStatus): ComputerStatusFrame {
  return { type: COMPUTER_STATUS_FRAME, status };
}

/** 坏形状 / 未知状态 → null。 */
export function decodeComputerStatusFrame(value: unknown): ComputerStatusFrame | null {
  if (!isRecord(value) || value["type"] !== COMPUTER_STATUS_FRAME) return null;
  const { status } = value;
  return COMPUTER_STATUSES.some((known) => known === status)
    ? { type: COMPUTER_STATUS_FRAME, status: status as ComputerMachineStatus }
    : null;
}
