// 数据通道 worker 里一个挂载的接管、尺寸与输入排队（ADR-0016 修订，ADR-0028「尺寸本地先定」，SIGO-291）。
//
// - 接管加 RESIZE 合成一条 take 记录发出，不等回执；本地引擎当场按目标尺寸 reflow，画面不等 PTY。
// - 接管代次由 Companion 单调分配，这里按 takeId 对账：回执前的输入与图片排队，taken 后按原顺序带新代次发出；
//   conflict / unavailable 时丢弃（告诉主线程没发出），画面退回 PTY 尺寸。
// - 每条输入带序号，Companion 逐条回执（SIGO-300）。代次过期或未持有被拒时，被拒那条和之后还没回执的输入
//   放回队首，请主线程按 ADR-0016 重新接管，回执到后按原顺序重发一次；重发不了或又被拒时告诉主线程没发出。
// - 本端持有时改尺寸同样本地先定：PTY 回报追上本地尺寸之前，中途回报的旧尺寸不把画面拉回去。
// - 别人持有时不发尺寸（后台挂着、窗格变化都不算获得注意）；画面跟对方的 PTY 尺寸。
// 与传输、解析引擎无关：效果经 ports 交出，单测直接驱动。
import {
  MAX_TERMINAL_INPUT_CHUNK_BYTES,
  TERMINAL_IMAGE_CHUNK_BYTES,
  type ControlRecord,
  type InputReceipt,
  type TerminalGrid,
  type UpstreamRecord,
} from "@sigo/terminals/contract";

import type { FromChannel, ToChannel } from "./channel-protocol.ts";

type ImageMessage = Extract<ToChannel, { t: "image" }>;
/** 排在接管回执之后的上行内容：输入字节，或一整张待切片的图片。 */
type Queued =
  /** `resent`：被拒后放回来的输入，再被拒就不重试。 */
  | { readonly kind: "input"; readonly data: Uint8Array; readonly resent?: true }
  | { readonly kind: "image"; readonly image: ImageMessage };

export interface ChannelMountPorts {
  send(record: UpstreamRecord): void;
  post(message: FromChannel): void;
  /** 第一次知道尺寸时挂上本地引擎。 */
  mountEngine(grid: TerminalGrid): void;
  resizeEngine(grid: TerminalGrid): void;
}

const same = (a: TerminalGrid | undefined, b: TerminalGrid | undefined) =>
  !!a && !!b && a.cols === b.cols && a.rows === b.rows;

export class ChannelMount {
  readonly id: number;
  readonly #ports: ChannelMountPorts;
  /** 窗格可见（前台标签或场景槽）；后台标签里本机持有的终端租约挂起，控制状态是 none。 */
  #visible: boolean;
  #epoch = 0;
  #owner: ControlRecord["owner"] = "none";
  /** 等回执的接管；有它时输入排队。 */
  #pendingTake: number | undefined;
  readonly #queue: Queued[] = [];
  /** 被拒的输入等主线程重新接管（已发 retake，还没收到 take）；期间新输入也排队，保持顺序。 */
  #awaitingTake = false;
  #nextSeq = 1;
  /** 已发出、还没回执的输入（按序号顺序）。 */
  readonly #inflight = new Map<number, { data: Uint8Array; resent: boolean }>();
  /** core 回报的 PTY 尺寸。 */
  #pty: TerminalGrid | undefined;
  /** 本地先定的尺寸：接管或改尺寸已发出，PTY 还没跟上。 */
  #local: TerminalGrid | undefined;
  /** 本地引擎此刻的网格（未挂上时没有）。 */
  #drawn: TerminalGrid | undefined;

  constructor(id: number, visible: boolean, ports: ChannelMountPorts) {
    this.id = id;
    this.#visible = visible;
    this.#ports = ports;
  }

  get engineMounted(): boolean {
    return this.#drawn !== undefined;
  }

  setVisible(visible: boolean) {
    this.#visible = visible;
    this.#ports.send({ kind: "visibility", mountId: this.id, visible });
  }

  /** core 回报的 PTY 尺寸。 */
  size(cols: number, rows: number) {
    this.#pty = { cols, rows };
    if (same(this.#local, this.#pty)) this.#local = undefined;
    this.#apply();
    this.#ports.post({ t: "size", mountId: this.id, cols, rows });
  }

  control(record: ControlRecord) {
    this.#epoch = record.epoch;
    this.#owner = record.owner;
    if (record.takeId !== 0 && record.takeId === this.#pendingTake) {
      this.#pendingTake = undefined;
      if (record.take === "taken") for (const item of this.#queue.splice(0)) this.#flush(item);
      else {
        this.discard();
        this.#local = undefined;
      }
    }
    // 别人持有、本端也没有接管在途：画面跟对方的 PTY 尺寸（ADR-0016：尺寸归最近被看着的一端，另一端留白）。
    if (this.#owner === "other" && this.#pendingTake === undefined) this.#local = undefined;
    this.#apply();
    this.#ports.post({
      t: "control",
      mountId: this.id,
      epoch: record.epoch,
      takeId: record.takeId,
      take: record.take,
      owner: record.owner,
      ...(record.owner === "other" && { holder: record.holder }),
      viewers: record.viewers,
    });
  }

  /** 接管加 RESIZE（不等回执）：本地画面当场按目标尺寸 reflow。 */
  take(takeId: number, grid: TerminalGrid) {
    this.#pendingTake = takeId;
    this.#awaitingTake = false;
    this.#ports.send({ kind: "take", mountId: this.id, takeId, ...grid });
    this.#local = same(grid, this.#pty) ? undefined : grid;
    this.#apply();
  }

  resize(grid: TerminalGrid) {
    // 没有输入权时改尺寸要经接管（主线程负责发 take）。后台标签里的窗格例外：本机持有的终端租约挂起，
    // 尺寸照发，Companion 只认挂起的本端租约（ADR-0016 修订），别人持有时它不写。
    const background = this.#owner === "none" && !this.#visible;
    if ((this.#owner !== "self" && !background) || this.#pendingTake !== undefined) return;
    this.#ports.send({ kind: "resize", mountId: this.id, epoch: this.#epoch, ...grid });
    this.#local = same(grid, this.#pty) ? undefined : grid;
    this.#apply();
  }

  input(data: Uint8Array) {
    if (data.byteLength === 0) return;
    if (this.#pendingTake !== undefined || this.#awaitingTake)
      this.#queue.push({ kind: "input", data });
    else if (this.#owner === "self") this.#writeInput(data);
    // 没有输入权也没在接管：不写（主线程先发 take 再发输入）。
    else this.#ports.post({ t: "unsent", mountId: this.id, bytes: data.byteLength });
  }

  image(image: ImageMessage) {
    if (this.#pendingTake !== undefined || this.#awaitingTake)
      this.#queue.push({ kind: "image", image });
    else if (this.#owner === "self") this.#writeImage(image);
    else this.#rejectPaste(image.pasteId);
  }

  cancelPaste(pasteId: number) {
    const queued = this.#queue.findIndex(
      (item) => item.kind === "image" && item.image.pasteId === pasteId,
    );
    // 还在排队（等接管回执）：直接丢掉；已经发出：让 Companion 取消尚未提交的那次。
    if (queued >= 0) {
      this.#queue.splice(queued, 1);
      this.#rejectPaste(pasteId);
    } else this.#ports.send({ kind: "paste_cancel", mountId: this.id, pasteId });
  }

  /** Companion 对一条输入的回执。 */
  receipt(record: InputReceipt) {
    const sent = this.#inflight.get(record.seq);
    // 已经随前面那条被拒的一起放回队列（或挂载已结束）：这条回执不用再管。
    if (!sent) return;
    if (record.result === "accepted") {
      this.#inflight.delete(record.seq);
      return;
    }
    const retry = record.reason === "stale_epoch" || record.reason === "not_held";
    if (!retry || sent.resent) {
      this.#inflight.delete(record.seq);
      this.#ports.post({ t: "unsent", mountId: this.id, bytes: sent.data.byteLength });
      return;
    }
    // 同一代次上之后发出的输入也会被拒：一起按原顺序放回队首（它们发得比队列里的都早）。
    const back: Queued[] = [];
    let unsent = 0;
    let after = false;
    for (const [seq, item] of this.#inflight) {
      after ||= seq === record.seq;
      if (!after) continue;
      this.#inflight.delete(seq);
      if (item.resent) unsent += item.data.byteLength;
      else back.push({ kind: "input", data: item.data, resent: true });
    }
    this.#queue.unshift(...back);
    if (unsent) this.#ports.post({ t: "unsent", mountId: this.id, bytes: unsent });
    // 已有接管在途：排在它的回执之后；否则请主线程重新接管（它决定能不能接、按什么尺寸接）。
    if (this.#pendingTake === undefined && !this.#awaitingTake) {
      this.#awaitingTake = true;
      this.#ports.post({ t: "retake", mountId: this.id });
    }
  }

  /** 主线程接管不了（窗格已不可见、挂载正在卸下）：等重发的输入丢弃，告诉主线程没发出。 */
  dropUnsent() {
    if (!this.#awaitingTake) return;
    this.#awaitingTake = false;
    this.discard();
  }

  /** 接管被拒：排队的内容丢弃，告诉主线程没发出。 */
  discard() {
    let bytes = 0;
    for (const item of this.#queue.splice(0)) {
      if (item.kind === "input") bytes += item.data.byteLength;
      else this.#rejectPaste(item.image.pasteId);
    }
    this.#pendingTake = undefined;
    this.#awaitingTake = false;
    if (bytes) this.#ports.post({ t: "unsent", mountId: this.id, bytes });
  }

  /** 挂载结束：排队的与还没回执的输入都算没发出。 */
  end() {
    let bytes = 0;
    for (const item of this.#inflight.values()) bytes += item.data.byteLength;
    this.#inflight.clear();
    this.discard();
    if (bytes) this.#ports.post({ t: "unsent", mountId: this.id, bytes });
  }

  /** 引擎网格 = 本地先定的尺寸，否则 PTY 尺寸；变了就改引擎并告诉主线程（视图跟着改）。 */
  #apply() {
    if (!this.#pty) return;
    const target = this.#local ?? this.#pty;
    if (same(target, this.#drawn)) return;
    if (this.#drawn) this.#ports.resizeEngine(target);
    else this.#ports.mountEngine(target);
    this.#drawn = target;
    this.#ports.post({ t: "grid", mountId: this.id, ...target });
  }

  #rejectPaste(pasteId: number) {
    this.#ports.post({ t: "paste", mountId: this.id, pasteId, result: "rejected" });
  }

  #flush(item: Queued) {
    if (item.kind === "input") this.#writeInput(item.data, item.resent);
    else this.#writeImage(item.image);
  }

  /** 图片按 ≤32 KiB 切成 image 记录，带此刻的代次；末片带括号粘贴模式。 */
  #writeImage(image: ImageMessage) {
    const { data } = image;
    for (let offset = 0; offset < data.byteLength; offset += TERMINAL_IMAGE_CHUNK_BYTES) {
      const chunk = data.subarray(offset, offset + TERMINAL_IMAGE_CHUNK_BYTES);
      this.#ports.send({
        kind: "image",
        mountId: this.id,
        pasteId: image.pasteId,
        epoch: this.#epoch,
        imageType: image.type,
        total: data.byteLength,
        offset,
        last: offset + chunk.byteLength === data.byteLength,
        bracketed: image.bracketed,
        data: chunk,
      });
    }
  }

  #writeInput(data: Uint8Array, resent = false) {
    for (let offset = 0; offset < data.byteLength; offset += MAX_TERMINAL_INPUT_CHUNK_BYTES) {
      const seq = this.#nextSeq++;
      const chunk = data.subarray(offset, offset + MAX_TERMINAL_INPUT_CHUNK_BYTES);
      this.#inflight.set(seq, { data: chunk, resent });
      this.#ports.send({ kind: "input", mountId: this.id, epoch: this.#epoch, seq, data: chunk });
    }
  }
}
