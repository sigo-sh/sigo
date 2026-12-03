import { z } from "zod";

// 终端数据通道的 MessagePort 传输（ADR-0028，SIGO-289）：桌面托管的 Companion 经一条 MessagePort 直达
// 客户端的数据通道 worker，记录格式与 WebSocket 完全相同（见 `records.ts`）。
//
// - Companion → 客户端：每条消息是一段 `Uint8Array`（一条或多条下行记录）。
// - 客户端 → Companion：一段 `Uint8Array`（上行记录），或 `{ ack }`：客户端已处理的下行字节数（增量）。
//   MessagePort 没有发送缓冲可查，Companion 用「已发 − 已确认」当待写字节做背压，与 WebSocket 的待写量同义。
// - 结束：任一端 `close()` 端口；另一端收到端口的 close 事件（Electron 的 MessagePort 扩展）。Companion 关之前
//   先发 `end` 记录。

/** 客户端攒够这么多已处理字节就回一次确认（不到也在本轮消息处理完后回）。 */
export const RECORD_PORT_ACK_BYTES: number = 64 * 1024;

export interface RecordPortAck {
  ack: number;
}
export const recordPortAckSchema: z.ZodType<RecordPortAck> = z.strictObject({
  ack: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
});

/** 客户端 → Companion 的一条端口消息。 */
export type RecordPortUpstream = Uint8Array | RecordPortAck;
export const recordPortUpstreamSchema: z.ZodType<RecordPortUpstream> = z.union([
  z.instanceof(Uint8Array),
  recordPortAckSchema,
]);
