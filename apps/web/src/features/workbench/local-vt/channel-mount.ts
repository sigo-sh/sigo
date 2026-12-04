// 数据通道 worker 里一个挂载的接管、尺寸与输入排队（ADR-0016 修订，ADR-0028「尺寸本地先定」，SIGO-291）。
//
// - 接管加 RESIZE 合成一条 take 记录发出，不等回执；本地引擎当场按目标尺寸 reflow，画面不等 PTY。
// - 接管代次由 Companion 单调分配，这里按 takeId 对账：回执前的输入与图片排队，taken 后按原顺序带新代次发出；
//   conflict / unavailable 时丢弃（告诉主线程没发出），画面退回 PTY 尺寸。
// - 每条输入带序号，Companion 逐条回执（SIGO-300）。代次过期或未持有被拒时，被拒那条和之后还没回执的输入
//   放回队首，请主线程按 ADR-0016 重新接管，回执到后按原顺序重发一次；重发不了或又被拒时告诉主线程没发出。
// - 本端持有时改尺寸同样本地先定：PTY 回报追上本地尺寸之前，中途回报的旧尺寸不把画面拉回去。
// - 别人持有时不发尺寸（后台挂着、窗格变化都不算获得注意）；画面跟对方的 PTY 尺寸。
// - 接管回执 `TAKE_RECEIPT_TIMEOUT_MS` 内没到（Companion 卡住、通道半断）：不再等，排队内容报没发出。
// - 图片分片与输入同一序号空间、逐片回执（review B6）；被拒时整张图和输入一样放回重发一次。
// - 解析引擎超内存或崩溃后重建（终端变成空白）：卸下再挂上同一挂载，Companion 重放一屏完整画面；旧流迟到的
//   输出与 unmounted 不算数，本端原先持有的请主线程重新接管（review B2）。
// 代次、takeId、序号与切片由 `@sigo/terminals/client` 的 MountUplink 对账（手机共用）。
// 与传输、解析引擎无关：效果经 ports 交出，单测直接驱动。
import { MountUplink } from "@sigo/terminals/client";
import type {
  ControlRecord,
  InputReceipt,
  TerminalGrid,
  TerminalReference,
  UpstreamRecord,
} from "@sigo/terminals/contract";

import type { FromChannel, ToChannel } from "./channel-protocol.ts";

/** 接管发出后等回执的上限：Companion 正常在 openActive（数百毫秒）后回执。 */
export const TAKE_RECEIPT_TIMEOUT_MS = 5000;

type ImageMessage = Extract<ToChannel, { t: "image" }>;
/**
 * 排在接管回执之后、或已发出等回执的上行内容：输入字节，或一整张图片（按片发出）。
 * `resent`：被拒后放回来的，再被拒就不重试。
 */
type Sending =
  | { readonly kind: "input"; readonly data: Uint8Array; readonly resent?: true }
  | { readonly kind: "image"; readonly image: ImageMessage; readonly resent?: true };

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
  readonly #reference: TerminalReference;
  readonly #ports: ChannelMountPorts;
  readonly #uplink: MountUplink<Sending>;
  /** 窗格可见（前台标签或场景槽）；后台标签里本机持有的终端租约挂起，控制状态是 none。 */
  #visible: boolean;
  #owner: ControlRecord["owner"] = "none";
  /** 等接管回执时排队的内容。 */
  readonly #queue: Sending[] = [];
  /** 被拒的输入等主线程重新接管（已发 retake，还没收到 take）；期间新输入也排队，保持顺序。 */
  #awaitingTake = false;
  #takeTimer: ReturnType<typeof setTimeout> | undefined;
  /** core 回报的 PTY 尺寸。 */
  #pty: TerminalGrid | undefined;
  /** 本地先定的尺寸：接管或改尺寸已发出，PTY 还没跟上。 */
  #local: TerminalGrid | undefined;
  /** 本地引擎此刻的网格（未挂上时没有）。 */
  #drawn: TerminalGrid | undefined;
  /** 重新挂流中：还没收到旧流卸下的回复。 */
  #restarting = false;
  /** 重新挂流前本端持有：新流的控制到了就请主线程重新接管。 */
  #retakeAfterRestart = false;

  constructor(
    id: number,
    visible: boolean,
    reference: TerminalReference,
    ports: ChannelMountPorts,
  ) {
    this.id = id;
    this.#visible = visible;
    this.#reference = reference;
    this.#ports = ports;
    this.#uplink = new MountUplink(id);
  }

  get engineMounted(): boolean {
    return this.#drawn !== undefined;
  }

  get visible(): boolean {
    return this.#visible;
  }

  get #holding(): boolean {
    return this.#uplink.pendingTake !== undefined || this.#awaitingTake;
  }

  /** 向 Companion 挂上这个终端。 */
  open() {
    this.#ports.send({
      kind: "mount",
      mountId: this.id,
      visible: this.#visible,
      reference: this.#reference,
    });
  }

  /** 引擎重建后终端是空白的：卸下再挂上同一挂载，Companion 从一屏完整画面重新开始。 */
  restart() {
    this.#restarting = true;
    this.#retakeAfterRestart ||= this.#owner === "self";
    this.#ports.send({ kind: "unmount", mountId: this.id });
    this.open();
  }

  /** 这类下行记录现在算不算数：重新挂流期间旧流的输出不写进重建后的引擎。 */
  accepts(kind: "output"): boolean {
    return kind === "output" && !this.#restarting;
  }

  /** Companion 卸下了挂载；返回 false 表示这是重新挂流时旧流的回复，挂载照旧在。 */
  unmounted(): boolean {
    if (!this.#restarting) return true;
    this.#restarting = false;
    return false;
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
    this.#owner = record.owner;
    const answer = this.#uplink.control(record);
    if (answer?.latest) {
      this.#stopTakeTimer();
      if (answer.take === "taken") for (const item of this.#queue.splice(0)) this.#write(item);
      else {
        this.discard();
        this.#local = undefined;
      }
    }
    if (this.#retakeAfterRestart && !this.#restarting) {
      this.#retakeAfterRestart = false;
      if (record.owner !== "self" && !this.#holding) {
        this.#awaitingTake = true;
        this.#ports.post({ t: "retake", mountId: this.id });
      }
    }
    // 别人持有、本端也没有接管在途：画面跟对方的 PTY 尺寸（ADR-0016：尺寸归最近被看着的一端，另一端留白）。
    if (this.#owner === "other" && this.#uplink.pendingTake === undefined) this.#local = undefined;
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
    this.#awaitingTake = false;
    this.#ports.send(this.#uplink.take(grid, takeId));
    this.#stopTakeTimer();
    this.#takeTimer = setTimeout(() => this.#takeTimedOut(), TAKE_RECEIPT_TIMEOUT_MS);
    this.#local = same(grid, this.#pty) ? undefined : grid;
    this.#apply();
  }

  resize(grid: TerminalGrid) {
    // 没有输入权时改尺寸要经接管（主线程负责发 take）。后台标签里的窗格例外：本机持有的终端租约挂起，
    // 尺寸照发，Companion 只认挂起的本端租约（ADR-0016 修订），别人持有时它不写。
    const background = this.#owner === "none" && !this.#visible;
    if ((this.#owner !== "self" && !background) || this.#uplink.pendingTake !== undefined) return;
    this.#ports.send({ kind: "resize", mountId: this.id, epoch: this.#uplink.epoch, ...grid });
    this.#local = same(grid, this.#pty) ? undefined : grid;
    this.#apply();
  }

  input(data: Uint8Array) {
    if (data.byteLength === 0) return;
    this.#submit({ kind: "input", data });
  }

  image(image: ImageMessage) {
    this.#submit({ kind: "image", image });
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

  /** Companion 对一条输入或一片图片的回执。 */
  receipt(record: InputReceipt) {
    const answer = this.#uplink.receipt(record);
    // 已经随前面那条被拒的一起放回队列（或挂载已结束）：这条回执不用再管。
    if (!answer || answer.result === "accepted") return;
    const retry = answer.reason === "stale_epoch" || answer.reason === "not_held";
    if (!retry) {
      // 写不进、挂载已不在：只这一次算没发出（同一张图的其余分片随之撤回），之后的各等各的回执。
      // 回执丢失（outcome_unknown，SIGO-260）：可能已写进终端，报结果未知，不重放。
      this.#uplink.forget(answer.token);
      if (answer.reason === "outcome_unknown") this.#reportUnknown(answer.token);
      else this.#reportUnsent(answer.token);
      return;
    }
    // 同一代次上之后发出的也会被拒：一起取回（同一张图的其余分片随之撤回）。
    const rejected = [answer.token, ...this.#uplink.takeInflight(record.seq)].filter(
      (item, index, all) => all.indexOf(item) === index,
    );
    const back: Sending[] = [];
    for (const item of rejected)
      if (item.resent) this.#reportUnsent(item);
      else back.push({ ...item, resent: true });
    // 它们发得比队列里的都早：按原顺序放回队首。
    this.#queue.unshift(...back);
    // 已有接管在途：排在它的回执之后；否则请主线程重新接管（它决定能不能接、按什么尺寸接）。
    if (back.length && !this.#holding) {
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

  /** 接管被拒或超时：排队的内容丢弃，告诉主线程没发出。 */
  discard() {
    const queued = this.#queue.splice(0);
    this.#uplink.abandonTake();
    this.#stopTakeTimer();
    this.#awaitingTake = false;
    this.#reportUnsent(...queued);
  }

  /**
   * 挂载结束：排队的算没发出；已经发出、还没回执的结果未知（可能已写进终端，SIGO-260），
   * 报 `unknown` 且不重放。
   */
  end() {
    this.#reportUnknown(...this.#uplink.takeInflight());
    this.discard();
  }

  #submit(item: Sending) {
    if (this.#holding) this.#queue.push(item);
    else if (this.#owner === "self") this.#write(item);
    // 没有输入权也没在接管：不写（主线程先发 take 再发输入）。
    else this.#reportUnsent(item);
  }

  #takeTimedOut() {
    this.#takeTimer = undefined;
    this.discard();
    this.#local = undefined;
    this.#apply();
  }

  #stopTakeTimer() {
    if (this.#takeTimer === undefined) return;
    clearTimeout(this.#takeTimer);
    this.#takeTimer = undefined;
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

  /** 没发出的输入合并成一条 `unsent`，图片各回一条粘贴未写入。 */
  #reportUnsent(...items: Sending[]) {
    let bytes = 0;
    for (const item of items)
      if (item.kind === "input") bytes += item.data.byteLength;
      else this.#rejectPaste(item.image.pasteId);
    if (bytes) this.#ports.post({ t: "unsent", mountId: this.id, bytes });
  }

  /** 已发出、回执丢失的输入合并成一条 `unknown`；图片各回一条粘贴结果未知。 */
  #reportUnknown(...items: Sending[]) {
    let bytes = 0;
    for (const item of items)
      if (item.kind === "input") bytes += item.data.byteLength;
      else
        this.#ports.post({
          t: "paste",
          mountId: this.id,
          pasteId: item.image.pasteId,
          result: "unknown",
        });
    if (bytes) this.#ports.post({ t: "unknown", mountId: this.id, bytes });
  }

  #rejectPaste(pasteId: number) {
    this.#ports.post({ t: "paste", mountId: this.id, pasteId, result: "rejected" });
  }

  /** 按片发出，带此刻的代次；每片等 Companion 回执。 */
  #write(item: Sending) {
    const records =
      item.kind === "input"
        ? this.#uplink.input(item.data, item)
        : this.#uplink.image(item.image, item);
    for (const record of records) this.#ports.send(record);
  }
}
