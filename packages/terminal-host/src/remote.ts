import { z } from "zod";

import {
  TERMINAL_HISTORY_PAGE_MAX,
  terminalHostResumeSchema,
  terminalHostPasteFields,
  terminalHostTakeSchema,
  terminalKeyEventSchema,
  terminalMouseEventSchema,
  terminalSelectEventSchema,
  terminalSearchFields,
  type TerminalHostGreeting,
  type TerminalHostMessage,
  type TerminalKeyEvent,
  type TerminalMouseEvent,
  type TerminalSelectEvent,
  type TerminalSearchOptions,
} from "./contract.ts";

// 远程 Host 通道的线上结构（SIGO-189，ADR-0017「远程走 Host」）：Companion 内嵌的 Host 经中继隧道或本机回环
// 把端口协议搬到远端。下行是一条字节流（整条通道一个 deflate-raw 流，每批同步刷出），流里是逐条记录；
// 上行是成批的请求，经 `/api/terminal/screen/update`（中继上是同一条隧道里的后续请求）送到 Companion。
//
// 记录：`u32 LE 长度`（不含这 4 字节）+ `u8 类型` + 内容。
// - 类型 0：JSON 消息（握手，或端口协议里不带帧的消息：end / control / written / unsent）；
// - 类型 1：帧，`u8 id 字节数` + id（UTF-8）+ 帧字节（ADR-0017 帧格式，原样）。

/** 单条记录的上限：整屏快照加一页历史远小于它；超过就当坏流处理。 */
export const MAX_REMOTE_RECORD: number = 4 * 1024 * 1024;

const RECORD_JSON = 0;
const RECORD_FRAME = 1;

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export class RemoteRecordError extends Error {
  override name = "RemoteRecordError";
}

/** 编一条记录。 */
export const SCREEN_PROTOCOL_VERSION = 2;
/** 一个屏幕订阅中尚未收到结果的输入上限，覆盖快速输入的按下和松开。 */
export const MAX_SCREEN_PENDING_INPUT = 256;
export const screenGreetingSchema: z.ZodObject<{
  kind: z.ZodLiteral<"screen-hello">;
  version: z.ZodLiteral<2>;
}> = z.object({
  kind: z.literal("screen-hello"),
  version: z.literal(SCREEN_PROTOCOL_VERSION),
});

export function encodeRemoteRecord(
  message: TerminalHostGreeting | TerminalHostMessage | z.infer<typeof screenGreetingSchema>,
): Uint8Array<ArrayBuffer> {
  if (message.kind === "frame") {
    const id = encoder.encode(message.id);
    const frame = new Uint8Array(message.frame);
    const record = new Uint8Array(4 + 1 + 1 + id.length + frame.length);
    const view = new DataView(record.buffer);
    view.setUint32(0, record.length - 4, true);
    record[4] = RECORD_FRAME;
    record[5] = id.length;
    record.set(id, 6);
    record.set(frame, 6 + id.length);
    return record;
  }
  const json = encoder.encode(JSON.stringify(message));
  const record = new Uint8Array(4 + 1 + json.length);
  new DataView(record.buffer).setUint32(0, record.length - 4, true);
  record[4] = RECORD_JSON;
  record.set(json, 5);
  return record;
}

/**
 * 逐块喂解压后的字节，取出完整记录。JSON 记录给出解析后的值（未校验，调用方按端口协议的 schema 收窄），
 * 帧记录给出 `{ kind: "frame", id, frame: ArrayBuffer }`。坏记录抛 `RemoteRecordError`。
 */
export class RemoteRecordReader {
  #pending: Uint8Array = new Uint8Array(0);

  push(chunk: Uint8Array): unknown[] {
    let pending: Uint8Array;
    if (this.#pending.length) {
      pending = new Uint8Array(this.#pending.length + chunk.length);
      pending.set(this.#pending);
      pending.set(chunk, this.#pending.length);
    } else pending = chunk;
    const messages: unknown[] = [];
    let offset = 0;
    while (pending.length - offset >= 4) {
      const length = new DataView(pending.buffer, pending.byteOffset + offset, 4).getUint32(
        0,
        true,
      );
      if (length < 1 || length > MAX_REMOTE_RECORD)
        throw new RemoteRecordError("Invalid remote record length.");
      if (pending.length - offset - 4 < length) break;
      messages.push(readRecord(pending.subarray(offset + 4, offset + 4 + length)));
      offset += 4 + length;
    }
    // 拷出剩余部分（输入可能是 Node 的池化 Buffer，它的 slice 只是视图）。
    this.#pending = new Uint8Array(pending.subarray(offset));
    return messages;
  }
}

function readRecord(record: Uint8Array): unknown {
  const type = record[0];
  if (type === RECORD_JSON) {
    try {
      return JSON.parse(decoder.decode(record.subarray(1)));
    } catch {
      throw new RemoteRecordError("Invalid remote message.");
    }
  }
  if (type !== RECORD_FRAME || record.length < 2)
    throw new RemoteRecordError("Unknown remote record.");
  const idLength = record[1] ?? 0;
  if (record.length < 2 + idLength) throw new RemoteRecordError("Truncated remote frame.");
  let id: string;
  try {
    id = decoder.decode(record.subarray(2, 2 + idLength));
  } catch {
    throw new RemoteRecordError("Invalid remote frame id.");
  }
  // 拷成独立的 ArrayBuffer：接收方会把它转移给渲染 Worker。
  return { kind: "frame", id, frame: new Uint8Array(record.subarray(2 + idLength)).buffer };
}

const subscriptionId: z.ZodString = z.string().min(1).max(64);
const referencePart: z.ZodString = z.string().min(1).max(256);

const gridPart: z.ZodNumber = z.number().int().min(1).max(65535);
const inputSeq: z.ZodNumber = z.number().int().min(0).max(0xffffffff);

/** 一段输入在一次上行里最多带的原始字节（base64 后仍在 4 KiB 请求体内）；更长的拆成几段，`more` 标记未完。 */
export const MAX_REMOTE_INPUT_CHUNK = 2048;

/**
 * 远端 → Companion 的请求：端口协议经 JSON 搬过来。`ready.received` 是远端累计收到的下行字节（压缩后），
 * Companion 据此算往返与在途字节（`RemotePacer`），给 Host 的 ready 由它放行；订阅一律按节拍推帧。
 * 接管与输入（take / input / key / mouse / resize / focus）只在这个访问会话经 TerminalControl 持有该终端的
 * 输入权时才交给 Host（Companion 核对），否则输入报 unsent、接管报 unavailable。`input.data` 是 base64，
 * 长输入拆段：同一 `seq` 的前几段带 `more: true`，最后一段到了才写。
 */
export type RemoteHostRequest = RemoteHostCommand & { readonly requestId?: number | undefined };
type RemoteHostCommand =
  | {
      readonly kind: "subscribe";
      readonly id: string;
      readonly coreId: string;
      readonly address: string;
      readonly paced?: boolean | undefined;
      readonly history?: boolean | undefined;
      readonly extras?: boolean | undefined;
      readonly searchPaging?: boolean | undefined;
    }
  | { readonly kind: "unsubscribe"; readonly id: string }
  | { readonly kind: "ready"; readonly id: string; readonly received?: number | undefined }
  | { readonly kind: "pause"; readonly id: string }
  | Readonly<z.infer<typeof terminalHostResumeSchema>>
  | {
      readonly kind: "history";
      readonly id: string;
      readonly first: number;
      readonly count: number;
    }
  | Readonly<z.infer<typeof terminalHostTakeSchema>>
  | {
      readonly kind: "input";
      readonly id: string;
      readonly seq: number;
      readonly data: string;
      readonly more?: boolean | undefined;
      readonly part?: number | undefined;
    }
  | {
      readonly kind: "guarded-paste";
      readonly id: string;
      readonly seq: number;
      readonly takeId: number;
      readonly bracketed: boolean;
      readonly data: string;
      readonly more?: boolean | undefined;
      readonly part?: number | undefined;
    }
  | { readonly kind: "resize"; readonly id: string; readonly cols: number; readonly rows: number }
  | { readonly kind: "focus"; readonly id: string; readonly focused: boolean }
  | { readonly kind: "release"; readonly id: string }
  | {
      readonly kind: "key";
      readonly id: string;
      readonly seq: number;
      readonly event: TerminalKeyEvent;
    }
  | {
      readonly kind: "mouse";
      readonly id: string;
      readonly seq: number;
      readonly event: TerminalMouseEvent;
    }
  /** SIGO-192：选区手势与回看搜索，只读，不要输入权。 */
  | {
      readonly kind: "select";
      readonly id: string;
      readonly seq: number;
      readonly event: TerminalSelectEvent;
    }
  | (TerminalSearchOptions & {
      readonly kind: "search";
      readonly id: string;
      readonly seq: number;
      readonly query: string;
    })
  | { readonly kind: "cell"; readonly id: string; readonly width: number; readonly height: number };

export const remoteHostRequestSchema: z.ZodType<RemoteHostRequest> = z.intersection(
  z.object({ requestId: z.int().positive().optional() }),
  z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("subscribe"),
      id: subscriptionId,
      coreId: referencePart,
      address: referencePart,
      paced: z.boolean().optional(),
      history: z.boolean().optional(),
      extras: z.boolean().optional(),
      searchPaging: z.boolean().optional(),
    }),
    z.object({ kind: z.literal("unsubscribe"), id: subscriptionId }),
    z.object({
      kind: z.literal("ready"),
      id: subscriptionId,
      received: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
    }),
    z.object({ kind: z.literal("pause"), id: subscriptionId }),
    terminalHostResumeSchema,
    z.object({
      kind: z.literal("history"),
      id: subscriptionId,
      first: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      count: z.number().int().positive().max(TERMINAL_HISTORY_PAGE_MAX),
    }),
    terminalHostTakeSchema,
    z.object({
      kind: z.literal("input"),
      id: subscriptionId,
      seq: inputSeq,
      data: z.base64().max(Math.ceil(MAX_REMOTE_INPUT_CHUNK / 3) * 4),
      more: z.boolean().optional(),
      part: z.int().nonnegative().optional(),
    }),
    z.object({
      kind: z.literal("guarded-paste"),
      ...terminalHostPasteFields,
      data: z.base64().max(Math.ceil(MAX_REMOTE_INPUT_CHUNK / 3) * 4),
      more: z.boolean().optional(),
      part: z.int().nonnegative().optional(),
    }),
    z.object({ kind: z.literal("resize"), id: subscriptionId, cols: gridPart, rows: gridPart }),
    z.object({ kind: z.literal("focus"), id: subscriptionId, focused: z.boolean() }),
    z.object({ kind: z.literal("release"), id: subscriptionId }),
    z.object({
      kind: z.literal("key"),
      id: subscriptionId,
      seq: inputSeq,
      event: terminalKeyEventSchema,
    }),
    z.object({
      kind: z.literal("mouse"),
      id: subscriptionId,
      seq: inputSeq,
      event: terminalMouseEventSchema,
    }),
    z.object({
      kind: z.literal("select"),
      id: subscriptionId,
      seq: inputSeq,
      event: terminalSelectEventSchema,
    }),
    z.object({
      kind: z.literal("search"),
      id: subscriptionId,
      seq: inputSeq,
      ...terminalSearchFields,
    }),
    z.object({
      kind: z.literal("cell"),
      id: subscriptionId,
      width: z.number().int().min(1).max(1024),
      height: z.number().int().min(1).max(1024),
    }),
  ]),
);

/** 一次上行最多的请求数：请求体受工作台 4 KiB 上限约束。 */
export const MAX_REMOTE_REQUESTS = 16;

/** `/api/terminal/screen/update` 的请求体：哪条通道、按序的一批请求。 */
export interface RemoteScreenUpdate {
  readonly channel: string;
  readonly messages: readonly RemoteHostRequest[];
}

export const remoteScreenUpdateSchema: z.ZodType<RemoteScreenUpdate> = z.object({
  channel: z.uuid(),
  messages: z.array(remoteHostRequestSchema).min(1).max(MAX_REMOTE_REQUESTS),
});

/** `/api/terminal/screen` 的请求体（另带受信设备的持钥证明）：通道 id 由远端生成。 */
export const remoteScreenOpenSchema: z.ZodType<{
  readonly channel: string;
  readonly version?: number | undefined;
  readonly protocol?: number | undefined;
}> = z.object({
  channel: z.uuid(),
  version: z.int().optional(),
  // 旧缓存页面省略版本，由打开通道的路由统一回 426。
  protocol: z.number().int().nonnegative().optional(),
});
