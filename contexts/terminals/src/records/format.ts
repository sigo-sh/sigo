import type { ControlHolder } from "../control-holder.ts";
import type { TerminalImageType } from "../image-paste-contract.ts";
import type { TerminalReference } from "../reference.ts";

// 终端数据通道的二进制记录（ADR-0028）：桌面、浏览器、中继、手机共用这一种线上格式。
//
// 一条记录 = u32 LE 长度（其后的字节数，含类型）+ u8 类型 + 字段。整数一律小端；字符串 str16 = u16 LE 字节数 + UTF-8。
// 解码严格：截断、超长、未知类型、字段越界都抛 `TerminalRecordError`，调用方结束整条通道，不跳过继续。
// 上行（客户端 → Companion）与下行（Companion → 客户端）类型码分开，收到另一方向的类型按未知类型处理。
//
// 上行：
//   0x01 mount       mountId u32, flags u8（bit0 可见、bit1 只要当前屏幕不带历史）, environmentId str16, coreId str16,
//                    address str16
//   0x02 unmount     mountId u32
//   0x03 visibility  mountId u32, visible u8（0/1）
//   0x04 take        mountId u32, takeId u32（≥1，客户端分配）, cols u16, rows u16 —— 接管与 RESIZE 合成一条
//   0x05 resize      mountId u32, epoch u32, cols u16, rows u16 —— 已持有输入权时改尺寸
//   0x06 input       mountId u32, epoch u32, seq u32（≥1，客户端按挂载递增）, 字节（1..64 KiB）——每条都有回执
//   0x07 image       mountId u32, pasteId u32, epoch u32, seq u32（与 input 同一序号空间）, type u8,
//                    flags u8（bit0 末片、bit1 括号粘贴）, total u32, offset u32, 字节（1..32 KiB）
//   0x08 paste_cancel mountId u32, pasteId u32 —— 取消尚未提交的图片粘贴（切换窗格、失焦等，ADR-0027）
//   0x09 budget      bytesPerSecond u32（0 不限）—— 通道级（没有 mountId）：客户端声明这条通道的输出流量上限，
//                    Companion 按它延后转发终端输出（经中继的电脑 2 MB/s，ADR-0028「挂载策略」）
// 下行：
//   0x41 hello       version u16, maxRecordBytes u32 —— 通道打开后的第一条
//   0x42 mounted     mountId u32
//   0x43 unmounted   mountId u32, reason u8
//   0x44 output      mountId u32, core 原始字节（1..64 KiB）
//   0x45 size        mountId u32, cols u16, rows u16 —— PTY 尺寸
//   0x46 control     mountId u32, epoch u32（服务端按挂载单调分配）, takeId u32（0 = 不是接管回复）, take u8,
//                    owner u8, [owner=other 时 holder], viewers u8 + holder × n
//                    holder = kind u8（1 computer、2 device）[device: name u16 字节数，0xffff 为 null，+ UTF-8]
//   0x47 paste       mountId u32, pasteId u32, result u8（1 已写入、2 未写入、3 不支持、4 格式无效、5 上传或落盘失败、
//                    6 目标机返回的路径无法粘贴）
//   0x48 end         reason u8 —— 通道结束原因，之后 Companion 关闭连接
//   0x49 input_receipt mountId u32, seq u32, result u8（1 已写入、2 被拒）, reason u8（已写入为 0；被拒 1 代次过期、
//                    2 本端未持有输入权、3 写不进终端、4 挂载已不在、5 写已发出但结果未知）—— 每条 input 与 image 分片
//                    恰好一条（SIGO-300、SIGO-260）

export const TERMINAL_RECORDS_VERSION = 1;
/** WebSocket 子协议：版本不对时握手失败（426），不靠记录里协商。 */
export const TERMINAL_RECORDS_PROTOCOL = "sigo.terminal-records.v1";
/** Companion 本机监听上的数据通道（WebSocket 升级）。 */
export const TERMINAL_RECORDS_PATH = "/api/terminal/records";

/**
 * 客户端本地终端引擎的历史档位（ADR-0028）：可见与最近访问的终端 recent，其余后台常挂的 background。
 * Companion 挂载时请 core 重放的历史行数按挂载可见性取同一档位；`@sigo/terminal-vt` 的回滚上限与之一致（Web 有测试核对）。
 */
export const TERMINAL_HISTORY_LINES: Readonly<{ recent: number; background: number }> = {
  recent: 10_000,
  background: 2000,
};

/** 单条终端输出、单条输入的字节上限（ADR-0028：写入按 ≤64 KB 切片）。 */
export const MAX_TERMINAL_OUTPUT_CHUNK_BYTES: number = 64 * 1024;
export const MAX_TERMINAL_INPUT_CHUNK_BYTES: number = 64 * 1024;
/** 单条记录长度上限（长度字段的值）：最大的字节载荷加上定长字段的余量。 */
export const MAX_TERMINAL_RECORD_BYTES: number = 64 * 1024 + 64;

export type TerminalRecordFailure = "truncated" | "too_large" | "unknown_type" | "out_of_range";

export class TerminalRecordError extends Error {
  readonly code: TerminalRecordFailure;
  constructor(code: TerminalRecordFailure, detail: string) {
    super(`Terminal record ${code}: ${detail}`);
    this.name = "TerminalRecordError";
    this.code = code;
  }
}

export const UNMOUNT_REASONS = [
  "unmounted",
  "terminal_unavailable",
  "terminal_ended",
  "core_unavailable",
  "denied",
  "limit",
] as const;
export type UnmountReason = (typeof UNMOUNT_REASONS)[number];

export const CHANNEL_END_REASONS = [
  "session_ended",
  "access_revoked",
  "core_changed",
  "shutdown",
  "protocol_error",
  "backlog",
] as const;
export type ChannelEndReason = (typeof CHANNEL_END_REASONS)[number];

export const TAKE_RESULTS = ["none", "taken", "conflict", "unavailable"] as const;
export type TakeResult = (typeof TAKE_RESULTS)[number];

export const CONTROL_OWNERS = ["none", "self", "other"] as const;
export type ControlOwner = (typeof CONTROL_OWNERS)[number];

/**
 * 图片粘贴的结果（ADR-0027：上传失败与路径写入失败分别反馈）。`rejected` 是路径没有写入：取消、后续输入、
 * 输入权代次已变、目标实例已换。新结果只追加在末尾，已有的线上代码不变。
 */
export const PASTE_RESULTS = [
  "done",
  "rejected",
  "unsupported",
  "invalid",
  "failed",
  "path_invalid",
] as const;
export type PasteResult = (typeof PASTE_RESULTS)[number];

/**
 * 输入被拒的原因（SIGO-300）：`stale_epoch` 记录的代次不是本挂载当前的租约代次（别处接管过）；`not_held` 本端
 * 没有输入权（未接管、租约挂起）；`unavailable` 写不进终端（core 连接断了）；`unmounted` 挂载已结束；
 * `outcome_unknown` 字节已交给 core 但回执丢失（SIGO-260），可能已经写进终端，客户端提示结果未知、不得重放。
 * 前两种客户端可以重新接管后重发。新原因只追加在末尾。
 */
export const INPUT_REJECTIONS = [
  "stale_epoch",
  "not_held",
  "unavailable",
  "unmounted",
  "outcome_unknown",
] as const;
export type InputRejection = (typeof INPUT_REJECTIONS)[number];

/** 一条输入记录的回执。 */
export type InputReceipt = { kind: "input_receipt"; mountId: number; seq: number } & (
  | { result: "accepted" }
  | { result: "rejected"; reason: InputRejection }
);

export type UpstreamRecord =
  | {
      kind: "mount";
      mountId: number;
      visible: boolean;
      reference: TerminalReference;
      /** 首屏只要当前屏幕、不带 core 的近期历史（手机原生终端沿用观察流的首屏，省中继流量）。 */
      screenOnly?: boolean;
    }
  | { kind: "unmount"; mountId: number }
  | { kind: "visibility"; mountId: number; visible: boolean }
  | { kind: "take"; mountId: number; takeId: number; cols: number; rows: number }
  | { kind: "resize"; mountId: number; epoch: number; cols: number; rows: number }
  | { kind: "input"; mountId: number; epoch: number; seq: number; data: Uint8Array }
  | {
      kind: "image";
      mountId: number;
      pasteId: number;
      epoch: number;
      /** 与 input 共用同一序号空间，逐片回执（`input_receipt`）。 */
      seq: number;
      imageType: TerminalImageType;
      total: number;
      offset: number;
      last: boolean;
      bracketed: boolean;
      data: Uint8Array;
    }
  | { kind: "paste_cancel"; mountId: number; pasteId: number }
  | { kind: "budget"; bytesPerSecond: number };

export type ControlRecord = {
  kind: "control";
  mountId: number;
  epoch: number;
  takeId: number;
  take: TakeResult;
  viewers: ControlHolder[];
} & ({ owner: "none" | "self" } | { owner: "other"; holder: ControlHolder });

export type DownstreamRecord =
  | { kind: "hello"; version: number; maxRecordBytes: number }
  | { kind: "mounted"; mountId: number }
  | { kind: "unmounted"; mountId: number; reason: UnmountReason }
  | { kind: "output"; mountId: number; data: Uint8Array }
  | { kind: "size"; mountId: number; cols: number; rows: number }
  | ControlRecord
  | { kind: "paste"; mountId: number; pasteId: number; result: PasteResult }
  | { kind: "end"; reason: ChannelEndReason }
  | InputReceipt;

export type TerminalRecord = UpstreamRecord | DownstreamRecord;
export type RecordDirection = "up" | "down";
