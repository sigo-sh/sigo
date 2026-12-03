import { controlHolderSchema, type ControlHolder } from "./control-holder.ts";
import {
  MAX_TERMINAL_IMAGE_BYTES,
  TERMINAL_IMAGE_CHUNK_BYTES,
  terminalImageTypes,
  type TerminalImageType,
} from "./image-paste-contract.ts";
import { terminalReferenceSchema, type TerminalReference } from "./reference.ts";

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
//   0x07 image       mountId u32, pasteId u32, epoch u32, type u8, flags u8（bit0 末片、bit1 括号粘贴）,
//                    total u32, offset u32, 字节（1..32 KiB）
//   0x08 paste_cancel mountId u32, pasteId u32 —— 取消尚未提交的图片粘贴（切换窗格、失焦等，ADR-0027）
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
//                    2 本端未持有输入权、3 写不进终端、4 挂载已不在）—— 每条 input 恰好一条（SIGO-300）

export const TERMINAL_RECORDS_VERSION = 1;
/** WebSocket 子协议：版本不对时握手失败（426），不靠记录里协商。 */
export const TERMINAL_RECORDS_PROTOCOL = "sigo.terminal-records.v1";
/** Companion 本机监听上的数据通道（WebSocket 升级）。 */
export const TERMINAL_RECORDS_PATH = "/api/terminal/records";

/** 单条终端输出、单条输入的字节上限（ADR-0028：写入按 ≤64 KB 切片）。 */
export const MAX_TERMINAL_OUTPUT_CHUNK_BYTES: number = 64 * 1024;
export const MAX_TERMINAL_INPUT_CHUNK_BYTES: number = 64 * 1024;
/** 单条记录长度上限（长度字段的值）：最大的字节载荷加上定长字段的余量。 */
export const MAX_TERMINAL_RECORD_BYTES: number = 64 * 1024 + 64;

const MAX_STRING_BYTES = 1024;
const MAX_RECORD_VIEWERS = 32;
const NULL_NAME = 0xffff;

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
 * 没有输入权（未接管、租约挂起）；`unavailable` 写不进终端（core 连接断了）；`unmounted` 挂载已结束。
 * 前两种客户端可以重新接管后重发。新原因只追加在末尾。
 */
export const INPUT_REJECTIONS = ["stale_epoch", "not_held", "unavailable", "unmounted"] as const;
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
      imageType: TerminalImageType;
      total: number;
      offset: number;
      last: boolean;
      bracketed: boolean;
      data: Uint8Array;
    }
  | { kind: "paste_cancel"; mountId: number; pasteId: number };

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

const TYPE_CODES = {
  mount: 0x01,
  unmount: 0x02,
  visibility: 0x03,
  take: 0x04,
  resize: 0x05,
  input: 0x06,
  image: 0x07,
  paste_cancel: 0x08,
  hello: 0x41,
  mounted: 0x42,
  unmounted: 0x43,
  output: 0x44,
  size: 0x45,
  control: 0x46,
  paste: 0x47,
  end: 0x48,
  input_receipt: 0x49,
} as const satisfies Record<TerminalRecord["kind"], number>;

const UPSTREAM_CODES: ReadonlySet<number> = new Set([1, 2, 3, 4, 5, 6, 7, 8]);

function outOfRange(detail: string): never {
  throw new TerminalRecordError("out_of_range", detail);
}

function checkId(value: number, name: string, min = 1) {
  if (!Number.isInteger(value) || value < min || value > 0xffffffff) outOfRange(name);
}

function checkGrid(cols: number, rows: number) {
  for (const value of [cols, rows])
    if (!Number.isInteger(value) || value < 1 || value > 0xffff) outOfRange("grid");
}

function checkBytes(data: Uint8Array, max: number, name: string) {
  if (data.length > max) throw new TerminalRecordError("too_large", name);
  if (data.length === 0) outOfRange(name);
}

function codeOf<T extends string>(values: readonly T[], value: T, name: string) {
  const index = values.indexOf(value);
  if (index < 0) outOfRange(name);
  return index;
}

// ---- 编码 ----

class Writer {
  readonly #parts: Uint8Array[] = [];
  #length = 0;

  u8(value: number) {
    this.#push(Uint8Array.of(value));
  }
  u16(value: number) {
    this.#push(Uint8Array.of(value & 0xff, value >>> 8));
  }
  u32(value: number) {
    const part = new Uint8Array(4);
    new DataView(part.buffer).setUint32(0, value, true);
    this.#push(part);
  }
  str(value: string) {
    const encoded = new TextEncoder().encode(value);
    if (encoded.length > MAX_STRING_BYTES) outOfRange("string");
    this.u16(encoded.length);
    this.#push(encoded);
  }
  bytes(value: Uint8Array) {
    this.#push(value);
  }
  holder(holder: ControlHolder) {
    if (holder.kind === "computer") return this.u8(1);
    this.u8(2);
    if (holder.name === null) return this.u16(NULL_NAME);
    if (holder.name.length > 256) outOfRange("holder name");
    this.str(holder.name);
  }
  finish(): Uint8Array<ArrayBuffer> {
    if (this.#length > MAX_TERMINAL_RECORD_BYTES)
      throw new TerminalRecordError("too_large", "record");
    const record = new Uint8Array(4 + this.#length);
    new DataView(record.buffer).setUint32(0, this.#length, true);
    let offset = 4;
    for (const part of this.#parts) {
      record.set(part, offset);
      offset += part.length;
    }
    return record;
  }
  #push(part: Uint8Array) {
    this.#parts.push(part);
    this.#length += part.length;
  }
}

function writeFields(writer: Writer, record: TerminalRecord) {
  if (record.kind === "hello") {
    checkId(record.version, "version");
    if (record.version > 0xffff) outOfRange("version");
    checkId(record.maxRecordBytes, "maxRecordBytes");
    writer.u16(record.version);
    writer.u32(record.maxRecordBytes);
    return;
  }
  if (record.kind === "end") {
    writer.u8(codeOf(CHANNEL_END_REASONS, record.reason, "end reason") + 1);
    return;
  }
  checkId(record.mountId, "mountId");
  writer.u32(record.mountId);
  switch (record.kind) {
    case "mount": {
      const reference = terminalReferenceSchema.safeParse(record.reference);
      if (!reference.success) outOfRange("reference");
      writer.u8((record.visible ? 1 : 0) | (record.screenOnly ? 2 : 0));
      writer.str(reference.data.environmentId);
      writer.str(reference.data.coreId);
      writer.str(reference.data.address);
      return;
    }
    case "unmount":
    case "mounted":
      return;
    case "visibility":
      writer.u8(record.visible ? 1 : 0);
      return;
    case "take":
      checkId(record.takeId, "takeId");
      checkGrid(record.cols, record.rows);
      writer.u32(record.takeId);
      writer.u16(record.cols);
      writer.u16(record.rows);
      return;
    case "resize":
      checkId(record.epoch, "epoch");
      checkGrid(record.cols, record.rows);
      writer.u32(record.epoch);
      writer.u16(record.cols);
      writer.u16(record.rows);
      return;
    case "size":
      checkGrid(record.cols, record.rows);
      writer.u16(record.cols);
      writer.u16(record.rows);
      return;
    case "input":
      checkId(record.epoch, "epoch");
      checkId(record.seq, "seq");
      checkBytes(record.data, MAX_TERMINAL_INPUT_CHUNK_BYTES, "input");
      writer.u32(record.epoch);
      writer.u32(record.seq);
      writer.bytes(record.data);
      return;
    case "input_receipt":
      checkId(record.seq, "seq");
      writer.u32(record.seq);
      writer.u8(record.result === "accepted" ? 1 : 2);
      writer.u8(
        record.result === "accepted"
          ? 0
          : codeOf(INPUT_REJECTIONS, record.reason, "input rejection") + 1,
      );
      return;
    case "output":
      checkBytes(record.data, MAX_TERMINAL_OUTPUT_CHUNK_BYTES, "output");
      writer.bytes(record.data);
      return;
    case "image":
      checkImage(record);
      writer.u32(record.pasteId);
      writer.u32(record.epoch);
      writer.u8(codeOf(terminalImageTypes, record.imageType, "image type") + 1);
      writer.u8((record.last ? 1 : 0) | (record.bracketed ? 2 : 0));
      writer.u32(record.total);
      writer.u32(record.offset);
      writer.bytes(record.data);
      return;
    case "unmounted":
      writer.u8(codeOf(UNMOUNT_REASONS, record.reason, "unmount reason") + 1);
      return;
    case "control":
      writeControl(writer, record);
      return;
    case "paste":
      checkId(record.pasteId, "pasteId");
      writer.u32(record.pasteId);
      writer.u8(codeOf(PASTE_RESULTS, record.result, "paste result") + 1);
      return;
    case "paste_cancel":
      checkId(record.pasteId, "pasteId");
      writer.u32(record.pasteId);
      return;
  }
}

function checkImage(record: Extract<UpstreamRecord, { kind: "image" }>) {
  checkId(record.pasteId, "pasteId");
  checkId(record.epoch, "epoch");
  checkBytes(record.data, TERMINAL_IMAGE_CHUNK_BYTES, "image chunk");
  checkId(record.total, "image total");
  checkId(record.offset, "image offset", 0);
  const end = record.offset + record.data.length;
  if (record.total > MAX_TERMINAL_IMAGE_BYTES || end > record.total) outOfRange("image range");
  if (record.last !== (end === record.total)) outOfRange("image last");
}

function writeControl(writer: Writer, record: ControlRecord) {
  checkId(record.epoch, "epoch");
  checkId(record.takeId, "takeId", 0);
  const take = codeOf(TAKE_RESULTS, record.take, "take result");
  if ((record.takeId === 0) !== (take === 0)) outOfRange("take result");
  if (record.viewers.length > MAX_RECORD_VIEWERS) outOfRange("viewers");
  writer.u32(record.epoch);
  writer.u32(record.takeId);
  writer.u8(take);
  writer.u8(codeOf(CONTROL_OWNERS, record.owner, "owner"));
  if (record.owner === "other") writer.holder(record.holder);
  writer.u8(record.viewers.length);
  for (const viewer of record.viewers) writer.holder(viewer);
}

/** 编码一条记录（带长度前缀）。字段越界或载荷超限时抛 `TerminalRecordError`。 */
export function encodeTerminalRecord(record: TerminalRecord): Uint8Array<ArrayBuffer> {
  const writer = new Writer();
  writer.u8(TYPE_CODES[record.kind]);
  writeFields(writer, record);
  return writer.finish();
}

/** 把多条记录编码成一段连续字节（一次发送多条）。 */
export function encodeTerminalRecords(records: readonly TerminalRecord[]): Uint8Array<ArrayBuffer> {
  const encoded = records.map(encodeTerminalRecord);
  const total = new Uint8Array(encoded.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of encoded) {
    total.set(part, offset);
    offset += part.length;
  }
  return total;
}

// ---- 解码 ----

const utf8 = new TextDecoder("utf-8", { fatal: true });

class Reader {
  readonly #view: DataView;
  readonly #bytes: Uint8Array;
  #offset = 0;

  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
    this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  u8(): number {
    this.#need(1);
    return this.#view.getUint8(this.#offset++);
  }
  u16(): number {
    this.#need(2);
    const value = this.#view.getUint16(this.#offset, true);
    this.#offset += 2;
    return value;
  }
  u32(): number {
    this.#need(4);
    const value = this.#view.getUint32(this.#offset, true);
    this.#offset += 4;
    return value;
  }
  id(name: string, min = 1): number {
    const value = this.u32();
    if (value < min) outOfRange(name);
    return value;
  }
  grid(): { cols: number; rows: number } {
    const cols = this.u16();
    const rows = this.u16();
    checkGrid(cols, rows);
    return { cols, rows };
  }
  flag(name: string): boolean {
    const value = this.u8();
    if (value > 1) outOfRange(name);
    return value === 1;
  }
  code<T>(values: readonly T[], name: string, offset = 1): T {
    const value = values[this.u8() - offset];
    if (value === undefined) outOfRange(name);
    return value;
  }
  str(length = this.u16()): string {
    if (length > MAX_STRING_BYTES) outOfRange("string");
    const raw = this.#take(length);
    try {
      return utf8.decode(raw);
    } catch {
      return outOfRange("string encoding");
    }
  }
  holder(): ControlHolder {
    const kind = this.u8();
    if (kind === 1) return { kind: "computer" };
    if (kind !== 2) outOfRange("holder");
    const length = this.u16();
    const holder = controlHolderSchema.safeParse({
      kind: "device",
      name: length === NULL_NAME ? null : this.str(length),
    });
    if (!holder.success) outOfRange("holder name");
    return holder.data;
  }
  /** 剩下的全部字节，按载荷上限检查（复制出来，不引用调用方的缓冲区）。 */
  rest(max: number, name: string): Uint8Array {
    const data = this.#take(this.#bytes.length - this.#offset).slice();
    checkBytes(data, max, name);
    return data;
  }
  end() {
    if (this.#offset !== this.#bytes.length) outOfRange("trailing bytes");
  }
  #take(length: number): Uint8Array {
    this.#need(length);
    const part = this.#bytes.subarray(this.#offset, this.#offset + length);
    this.#offset += length;
    return part;
  }
  #need(length: number) {
    if (this.#offset + length > this.#bytes.length)
      throw new TerminalRecordError("truncated", "field");
  }
}

function readUpstream(code: number, reader: Reader): UpstreamRecord {
  const mountId = reader.id("mountId");
  switch (code) {
    case 0x01: {
      const flags = reader.u8();
      if (flags > 3) outOfRange("mount flags");
      const reference = terminalReferenceSchema.safeParse({
        environmentId: reader.str(),
        coreId: reader.str(),
        address: reader.str(),
      });
      if (!reference.success) outOfRange("reference");
      return {
        kind: "mount",
        mountId,
        visible: (flags & 1) === 1,
        reference: reference.data,
        ...((flags & 2) === 2 && { screenOnly: true }),
      };
    }
    case 0x02:
      return { kind: "unmount", mountId };
    case 0x03:
      return { kind: "visibility", mountId, visible: reader.flag("visible") };
    case 0x04: {
      const takeId = reader.id("takeId");
      return { kind: "take", mountId, takeId, ...reader.grid() };
    }
    case 0x05: {
      const epoch = reader.id("epoch");
      return { kind: "resize", mountId, epoch, ...reader.grid() };
    }
    case 0x06: {
      const epoch = reader.id("epoch");
      const seq = reader.id("seq");
      return {
        kind: "input",
        mountId,
        epoch,
        seq,
        data: reader.rest(MAX_TERMINAL_INPUT_CHUNK_BYTES, "input"),
      };
    }
    case 0x08:
      return { kind: "paste_cancel", mountId, pasteId: reader.id("pasteId") };
    default: {
      const pasteId = reader.id("pasteId");
      const epoch = reader.id("epoch");
      const imageType = reader.code(terminalImageTypes, "image type");
      const flags = reader.u8();
      if (flags > 3) outOfRange("image flags");
      const record = {
        kind: "image",
        mountId,
        pasteId,
        epoch,
        imageType,
        total: reader.id("image total"),
        offset: reader.u32(),
        last: (flags & 1) === 1,
        bracketed: (flags & 2) === 2,
        data: reader.rest(TERMINAL_IMAGE_CHUNK_BYTES, "image chunk"),
      } as const;
      checkImage(record);
      return record;
    }
  }
}

function readDownstream(code: number, reader: Reader): DownstreamRecord {
  if (code === 0x41) {
    const version = reader.u16();
    if (version < 1) outOfRange("version");
    return { kind: "hello", version, maxRecordBytes: reader.id("maxRecordBytes") };
  }
  if (code === 0x48) return { kind: "end", reason: reader.code(CHANNEL_END_REASONS, "end reason") };
  const mountId = reader.id("mountId");
  switch (code) {
    case 0x42:
      return { kind: "mounted", mountId };
    case 0x43:
      return { kind: "unmounted", mountId, reason: reader.code(UNMOUNT_REASONS, "unmount reason") };
    case 0x44:
      return {
        kind: "output",
        mountId,
        data: reader.rest(MAX_TERMINAL_OUTPUT_CHUNK_BYTES, "output"),
      };
    case 0x45:
      return { kind: "size", mountId, ...reader.grid() };
    case 0x46:
      return readControl(mountId, reader);
    case 0x49:
      return readInputReceipt(mountId, reader);
    default: {
      const pasteId = reader.id("pasteId");
      return {
        kind: "paste",
        mountId,
        pasteId,
        result: reader.code(PASTE_RESULTS, "paste result"),
      };
    }
  }
}

function readInputReceipt(mountId: number, reader: Reader): InputReceipt {
  const seq = reader.id("seq");
  const result = reader.u8();
  const reason = reader.u8();
  if (result === 1 && reason === 0)
    return { kind: "input_receipt", mountId, seq, result: "accepted" };
  const rejection = INPUT_REJECTIONS[reason - 1];
  if (result !== 2 || rejection === undefined) outOfRange("input receipt");
  return { kind: "input_receipt", mountId, seq, result: "rejected", reason: rejection };
}

function readControl(mountId: number, reader: Reader): ControlRecord {
  const epoch = reader.id("epoch");
  const takeId = reader.u32();
  const take = reader.code(TAKE_RESULTS, "take result", 0);
  if ((takeId === 0) !== (take === "none")) outOfRange("take result");
  const owner = reader.code(CONTROL_OWNERS, "owner", 0);
  const holder = owner === "other" ? reader.holder() : undefined;
  const count = reader.u8();
  if (count > MAX_RECORD_VIEWERS) outOfRange("viewers");
  const viewers = Array.from({ length: count }, () => reader.holder());
  const base = { kind: "control", mountId, epoch, takeId, take, viewers } as const;
  if (holder) return { ...base, owner: "other", holder };
  if (owner === "other") return outOfRange("holder");
  return { ...base, owner };
}

const DOWNSTREAM_CODES: ReadonlySet<number> = new Set([
  0x41, 0x42, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
]);

/** 解码一条上行记录的正文（类型 + 字段，不含长度前缀）。 */
export function decodeUpstreamRecord(body: Uint8Array): UpstreamRecord {
  const reader = new Reader(body);
  const code = reader.u8();
  if (!UPSTREAM_CODES.has(code)) throw new TerminalRecordError("unknown_type", hexCode(code));
  const record = readUpstream(code, reader);
  reader.end();
  return record;
}

/** 解码一条下行记录的正文（类型 + 字段，不含长度前缀）。 */
export function decodeDownstreamRecord(body: Uint8Array): DownstreamRecord {
  const reader = new Reader(body);
  const code = reader.u8();
  if (!DOWNSTREAM_CODES.has(code)) throw new TerminalRecordError("unknown_type", hexCode(code));
  const record = readDownstream(code, reader);
  reader.end();
  return record;
}

function hexCode(code: number) {
  return `0x${code.toString(16)}`;
}

function readLength(bytes: Uint8Array, offset: number): number {
  const length = new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, true);
  if (length > MAX_TERMINAL_RECORD_BYTES) throw new TerminalRecordError("too_large", "record");
  if (length === 0) throw new TerminalRecordError("truncated", "empty record");
  return length;
}

/**
 * 解码一段完整的记录（一个 WebSocket 消息、一次 MessagePort 投递）：必须恰好由整条记录组成，
 * 任何一条失败整段失败，不交出前面已解出的记录。
 */
export function decodeTerminalRecords(bytes: Uint8Array, direction: "up"): UpstreamRecord[];
export function decodeTerminalRecords(bytes: Uint8Array, direction: "down"): DownstreamRecord[];
export function decodeTerminalRecords(
  bytes: Uint8Array,
  direction: RecordDirection,
): TerminalRecord[] {
  const reader =
    direction === "up"
      ? new TerminalRecordReader<TerminalRecord>(decodeUpstreamRecord)
      : new TerminalRecordReader<TerminalRecord>(decodeDownstreamRecord);
  const records = reader.push(bytes);
  reader.finish();
  return records;
}

/**
 * 字节流上的增量解码（中继、管道）：记录可以拆在任意位置；`finish()` 时还有残余即截断。
 * 一次失败后不再接受输入。`decode` 是 `decodeUpstreamRecord` 或 `decodeDownstreamRecord`。
 */
export class TerminalRecordReader<T extends TerminalRecord> {
  readonly #decode: (body: Uint8Array) => T;
  #pending: Uint8Array = new Uint8Array(0);
  #failed = false;

  constructor(decode: (body: Uint8Array) => T) {
    this.#decode = decode;
  }

  push(chunk: Uint8Array): T[] {
    if (this.#failed) throw new TerminalRecordError("out_of_range", "reader already failed");
    try {
      return this.#push(chunk);
    } catch (error) {
      this.#failed = true;
      throw error;
    }
  }

  finish(): void {
    if (this.#pending.length) {
      this.#failed = true;
      throw new TerminalRecordError("truncated", "stream ended inside a record");
    }
  }

  #push(chunk: Uint8Array): T[] {
    let bytes = chunk;
    if (this.#pending.length) {
      bytes = new Uint8Array(this.#pending.length + chunk.length);
      bytes.set(this.#pending);
      bytes.set(chunk, this.#pending.length);
    }
    const records: T[] = [];
    let offset = 0;
    while (bytes.length - offset >= 4) {
      const length = readLength(bytes, offset);
      if (bytes.length - offset - 4 < length) break;
      records.push(this.#decode(bytes.subarray(offset + 4, offset + 4 + length)));
      offset += 4 + length;
    }
    this.#pending = bytes.slice(offset);
    return records;
  }
}
