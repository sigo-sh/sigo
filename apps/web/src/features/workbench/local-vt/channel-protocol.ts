// 主线程 ↔ 数据通道 worker 的消息（ADR-0028，SIGO-285）。结构化克隆，两头都按外部输入校验。
// 终端字节只在 worker 里流动（WebSocket → 解析 worker）；主线程只发控制与已编码的输入，只收屏幕 SAB 与控制状态。
import {
  CHANNEL_END_REASONS,
  CONTROL_OWNERS,
  controlHolderSchema,
  TAKE_RESULTS,
  UNMOUNT_REASONS,
} from "@sigo/terminals/contract";
import { z } from "zod";

const mountId = z.number().int().min(1).max(0xffff_ffff);
const size = z.number().int().min(1).max(0xffff);
const bytes = z.instanceof(Uint8Array);

/**
 * 一条数据通道的传输（SIGO-289）：浏览器与未托管 Companion 的桌面是回环 WebSocket 地址，桌面托管 Companion 时是
 * 主进程交来的 MessagePort；Companion 连不上时 `unavailable`。
 */
export const recordLinkOfferSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("port"), port: z.instanceof(MessagePort) }),
  z.strictObject({ kind: z.literal("websocket"), url: z.url({ protocol: /^wss?$/ }) }),
  z.strictObject({ kind: z.literal("unavailable") }),
]);
export type RecordLinkOffer = z.infer<typeof recordLinkOfferSchema>;

export const toChannelSchema = z.discriminatedUnion("t", [
  /** 主线程编译好的 wasm 版 libghostty-vt（与主线程按键编码共用一份）。 */
  z.strictObject({ t: z.literal("init"), module: z.instanceof(WebAssembly.Module) }),
  /** 回应 worker 的 `link` 请求。 */
  z.strictObject({ t: z.literal("link"), link: recordLinkOfferSchema }),
  z.strictObject({
    t: z.literal("mount"),
    mountId,
    visible: z.boolean(),
    environmentId: z.string().min(1).max(1024),
    coreId: z.string().min(1).max(1024),
    address: z.string().min(1).max(1024),
  }),
  z.strictObject({ t: z.literal("unmount"), mountId }),
  z.strictObject({ t: z.literal("visibility"), mountId, visible: z.boolean() }),
  /** 接管加 RESIZE（不等回执）；之后的输入在 worker 里排队到代次确认。 */
  z.strictObject({ t: z.literal("take"), mountId, takeId: mountId, cols: size, rows: size }),
  z.strictObject({ t: z.literal("resize"), mountId, cols: size, rows: size }),
  /** 主线程已编码好的输入字节（按键、粘贴、输入法确认的文字）。 */
  z.strictObject({ t: z.literal("input"), mountId, data: bytes }),
]);
export type ToChannel = z.infer<typeof toChannelSchema>;

export const fromChannelSchema = z.discriminatedUnion("t", [
  /** worker 要开（或重开）数据通道：主线程按所在壳回一条传输。 */
  z.strictObject({ t: z.literal("link") }),
  /** 这个挂载的屏幕换了一块 SAB（挂上、超出容量、解析 worker 重建之后）。 */
  z.strictObject({
    t: z.literal("screen"),
    mountId,
    buffer: z.custom<SharedArrayBuffer>((value) => value instanceof SharedArrayBuffer),
  }),
  z.strictObject({ t: z.literal("size"), mountId, cols: size, rows: size }),
  z.strictObject({
    t: z.literal("control"),
    mountId,
    epoch: z.number().int().min(0),
    takeId: z.number().int().min(0),
    take: z.enum(TAKE_RESULTS),
    owner: z.enum(CONTROL_OWNERS),
    holder: controlHolderSchema.optional(),
    viewers: z.array(controlHolderSchema),
  }),
  /** 排队等代次的输入没能发出（接管被拒、挂载结束）。 */
  z.strictObject({ t: z.literal("unsent"), mountId, bytes: z.number().int().min(0) }),
  z.strictObject({ t: z.literal("unmounted"), mountId, reason: z.enum(UNMOUNT_REASONS) }),
  z.strictObject({ t: z.literal("clipboard"), mountId, text: z.string() }),
  /** 整条通道结束（撤权、Companion 停止、断线）：全部挂载随之结束。 */
  z.strictObject({
    t: z.literal("end"),
    reason: z.union([z.enum(CHANNEL_END_REASONS), z.literal("closed")]),
  }),
]);
export type FromChannel = z.infer<typeof fromChannelSchema>;
