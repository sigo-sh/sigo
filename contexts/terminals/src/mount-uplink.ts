// 一个挂载的上行对账（ADR-0016 修订、ADR-0028、SIGO-300）：Web 的数据通道 worker 与手机终端页共用。
//
// - 接管按客户端分配的 takeId 对账：只有最新一次接管的回执决定排队内容的去留，更早的回执只更新控制状态。
// - 代次（epoch）由 Companion 按挂载单调分配，跟着每条控制记录走；输入与图片默认带此刻的代次。
// - 输入按 ≤64 KiB、图片按 ≤32 KiB 切片，每片一个递增序号（同一序号空间），Companion 逐片回执；
//   回执按序号找回调用方交来的 token（输入、图片或一次写入）。
// 只产出记录、不发送：传输、排队与重试策略留在调用方。
import {
  MAX_TERMINAL_INPUT_CHUNK_BYTES,
  type ControlRecord,
  type InputRejection,
  type InputReceipt,
  type TakeResult,
  type TerminalGrid,
  type UpstreamRecord,
} from "./contract.ts";
import { TERMINAL_IMAGE_CHUNK_BYTES, type TerminalImageType } from "./image-paste-contract.ts";

export interface UplinkImage {
  readonly pasteId: number;
  readonly type: TerminalImageType;
  readonly data: Uint8Array;
  readonly bracketed: boolean;
}

/** 一条接管回执：`latest` 为假时这次接管已被更新的一次取代。 */
export interface TakeAnswer {
  takeId: number;
  take: Exclude<TakeResult, "none">;
  latest: boolean;
}

export type UplinkReceipt<T> =
  | { token: T; result: "accepted" }
  | { token: T; result: "rejected"; reason: InputRejection };

export class MountUplink<T> {
  readonly mountId: number;
  #epoch = 0;
  #nextTakeId = 1;
  #nextSeq = 1;
  /** 发出、还没回执的接管。 */
  readonly #takes = new Set<number>();
  #latestTake: number | undefined;
  /** 发出、还没回执的切片：序号 → token，按发送顺序。 */
  readonly #inflight = new Map<number, T>();

  constructor(mountId: number) {
    this.mountId = mountId;
  }

  /** 最近一条控制记录的代次。 */
  get epoch(): number {
    return this.#epoch;
  }

  /** 最新一次还没回执的接管。 */
  get pendingTake(): number | undefined {
    return this.#latestTake;
  }

  /** 接管加 RESIZE 合成一条记录；`takeId` 省略时按挂载递增分配。 */
  take(grid: TerminalGrid, takeId: number = this.#nextTakeId++): UpstreamRecord {
    this.#takes.add(takeId);
    this.#latestTake = takeId;
    return { kind: "take", mountId: this.mountId, takeId, cols: grid.cols, rows: grid.rows };
  }

  /** 不再等在途的接管（超时、挂载卸下）：之后到的回执只更新控制状态。 */
  abandonTake(): void {
    this.#takes.clear();
    this.#latestTake = undefined;
  }

  /** 收下一条控制记录：更新代次；它回复的是在途接管时给出结果。 */
  control(record: ControlRecord): TakeAnswer | undefined {
    this.#epoch = record.epoch;
    if (record.takeId === 0 || record.take === "none" || !this.#takes.delete(record.takeId))
      return undefined;
    const latest = record.takeId === this.#latestTake;
    if (latest) this.abandonTake();
    return { takeId: record.takeId, take: record.take, latest };
  }

  /** 输入切片成 input 记录；每片登记到 `token` 下等回执。 */
  input(data: Uint8Array, token: T, epoch: number = this.#epoch): UpstreamRecord[] {
    const records: UpstreamRecord[] = [];
    for (let offset = 0; offset < data.byteLength; offset += MAX_TERMINAL_INPUT_CHUNK_BYTES) {
      const chunk = data.subarray(offset, offset + MAX_TERMINAL_INPUT_CHUNK_BYTES);
      const seq = this.#track(token);
      records.push({ kind: "input", mountId: this.mountId, epoch, seq, data: chunk });
    }
    return records;
  }

  /** 图片切片成 image 记录（末片带括号粘贴模式）；每片登记到 `token` 下等回执。 */
  image(image: UplinkImage, token: T, epoch: number = this.#epoch): UpstreamRecord[] {
    const { data } = image;
    const records: UpstreamRecord[] = [];
    for (let offset = 0; offset < data.byteLength; offset += TERMINAL_IMAGE_CHUNK_BYTES) {
      const chunk = data.subarray(offset, offset + TERMINAL_IMAGE_CHUNK_BYTES);
      records.push({
        kind: "image",
        mountId: this.mountId,
        pasteId: image.pasteId,
        epoch,
        seq: this.#track(token),
        imageType: image.type,
        total: data.byteLength,
        offset,
        last: offset + chunk.byteLength === data.byteLength,
        bracketed: image.bracketed,
        data: chunk,
      });
    }
    return records;
  }

  /** 一条回执对应的发送；已经取回或不认识的序号给 undefined。 */
  receipt(record: InputReceipt): UplinkReceipt<T> | undefined {
    const token = this.#inflight.get(record.seq);
    if (token === undefined) return undefined;
    this.#inflight.delete(record.seq);
    return record.result === "accepted"
      ? { token, result: "accepted" }
      : { token, result: "rejected", reason: record.reason };
  }

  /**
   * 取回还在途的发送（从序号 `from` 起，省略则全部），按发送顺序、同一 token 只出现一次；之后它们的回执不再认。
   * 同一代次上被拒那条之后发出的也会被拒，调用方据此一起重发或报没发出。
   */
  takeInflight(from = 0): T[] {
    const tokens: T[] = [];
    for (const [seq, token] of this.#inflight) {
      if (seq < from) continue;
      this.#inflight.delete(seq);
      if (!tokens.includes(token)) tokens.push(token);
    }
    return tokens;
  }

  /** 不再等这次发送其余分片的回执（它已整体算作没发出）。 */
  forget(token: T): void {
    for (const [seq, item] of this.#inflight) if (item === token) this.#inflight.delete(seq);
  }

  #track(token: T): number {
    const seq = this.#nextSeq++;
    this.#inflight.set(seq, token);
    return seq;
  }
}
