import type { ControlHolder, ControlRecord, UpstreamRecord } from "@sigo/terminals/contract";
import { afterEach, expect, test, vi } from "vitest";

import { ChannelMount, TAKE_RECEIPT_TIMEOUT_MS } from "./channel-mount.ts";
import type { FromChannel } from "./channel-protocol.ts";

// 数据通道 worker 里一个挂载的接管与尺寸（SIGO-291，ADR-0016 修订）：接管加 RESIZE 一条记录发出、不等回执，
// 本地画面当场按新尺寸 reflow；代次确认前的输入排队，确认后按原顺序带新代次发出。
// 断言只看挂载对外的三样效果：发给 Companion 的上行记录、回主线程的消息、本地引擎的网格。

const other: ControlHolder = { kind: "device", name: "手机" };
const REFERENCE = { environmentId: "env-1", coreId: "core-1", address: "t7" };

function setup() {
  const sent: UpstreamRecord[] = [];
  const posted: FromChannel[] = [];
  const engine: { cols: number; rows: number }[] = [];
  const mount = new ChannelMount(7, true, REFERENCE, {
    send: (record) => sent.push(record),
    post: (message) => posted.push(message),
    mountEngine: (grid) => engine.push(grid),
    resizeEngine: (grid) => engine.push(grid),
  });
  const control = (
    owner: "none" | "self" | "other",
    epoch: number,
    extra: { takeId?: number; take?: ControlRecord["take"] } = {},
  ) =>
    mount.control({
      kind: "control",
      mountId: 7,
      epoch,
      takeId: extra.takeId ?? 0,
      take: extra.take ?? "none",
      viewers: [],
      ...(owner === "other" ? { owner, holder: other } : { owner }),
    });
  const receipt = (
    seq: number,
    reason?: "stale_epoch" | "not_held" | "unavailable" | "unmounted",
  ) =>
    mount.receipt(
      reason
        ? { kind: "input_receipt", mountId: 7, seq, result: "rejected", reason }
        : { kind: "input_receipt", mountId: 7, seq, result: "accepted" },
    );
  const seqs = () => sent.flatMap((record) => (record.kind === "input" ? [record.seq] : []));
  const inputs = () =>
    sent.flatMap((record) =>
      record.kind === "input" ? [`${record.epoch}:${new TextDecoder().decode(record.data)}`] : [],
    );
  const grids = () => posted.flatMap((m) => (m.t === "grid" ? [[m.cols, m.rows]] : []));
  return { mount, sent, posted, engine, control, receipt, seqs, inputs, grids };
}

const bytes = (text: string) => new TextEncoder().encode(text);

test("切到别人持有的终端：接管加 RESIZE 一条记录发出，本地画面当场按窗格尺寸 reflow，不等回执", () => {
  const { mount, sent, engine, control, grids } = setup();
  mount.size(80, 24);
  control("other", 1);
  expect(engine).toEqual([{ cols: 80, rows: 24 }]);

  mount.take(1, { cols: 120, rows: 40 });
  expect(sent).toEqual([{ kind: "take", mountId: 7, takeId: 1, cols: 120, rows: 40 }]);
  // 回执还没到，引擎与视图已经是本窗格的尺寸。
  expect(engine.at(-1)).toEqual({ cols: 120, rows: 40 });
  expect(grids().at(-1)).toEqual([120, 40]);

  // 回执前 core 再报一次旧尺寸（对方仍持有时的输出）：本地不退回去。
  mount.size(80, 24);
  expect(engine.at(-1)).toEqual({ cols: 120, rows: 40 });
});

test("代次确认前的输入排队，回执到后按原顺序带新代次发出", () => {
  const { mount, control, inputs } = setup();
  mount.size(80, 24);
  control("other", 1);
  mount.take(1, { cols: 120, rows: 40 });
  mount.input(bytes("a"));
  mount.input(bytes("b"));
  expect(inputs()).toEqual([]);
  // 别的设备期间又动了一下（代次变了，但不是本端回执）：仍排着。
  control("other", 2);
  mount.input(bytes("c"));
  expect(inputs()).toEqual([]);
  control("self", 3, { takeId: 1, take: "taken" });
  mount.input(bytes("d"));
  expect(inputs()).toEqual(["3:a", "3:b", "3:c", "3:d"]);
});

test("接管被拒：排队的输入丢弃并报没发出，本地画面退回 PTY 尺寸", () => {
  const { mount, posted, engine, control, inputs, grids } = setup();
  mount.size(80, 24);
  control("other", 1);
  mount.take(1, { cols: 120, rows: 40 });
  mount.input(bytes("xy"));
  control("other", 2, { takeId: 1, take: "conflict" });
  expect(inputs()).toEqual([]);
  expect(posted).toContainEqual({ t: "unsent", mountId: 7, bytes: 2 });
  expect(engine.at(-1)).toEqual({ cols: 80, rows: 24 });
  expect(grids().at(-1)).toEqual([80, 24]);
});

test("接管成功后 PTY 跟上本地尺寸：本地先定的尺寸让位给 core 回报，之后照常跟 PTY", () => {
  const { mount, engine, control } = setup();
  mount.size(80, 24);
  control("other", 1);
  mount.take(1, { cols: 120, rows: 40 });
  control("self", 2, { takeId: 1, take: "taken" });
  mount.size(120, 40);
  const settled = engine.length;
  // 之后别的设备接走、改成它的尺寸：画面跟对方的 PTY（另一端留白）。
  control("other", 3);
  mount.size(90, 30);
  expect(engine.slice(settled)).toEqual([{ cols: 90, rows: 30 }]);
});

test("本端持有时改尺寸：本地先 reflow，拖动中途回报的旧尺寸不把画面拉回去", () => {
  const { mount, sent, engine, control } = setup();
  mount.size(80, 24);
  control("self", 1);
  mount.resize({ cols: 100, rows: 30 });
  mount.resize({ cols: 110, rows: 32 });
  expect(sent.filter((r) => r.kind === "resize").map((r) => r.kind === "resize" && r.cols)).toEqual(
    [100, 110],
  );
  expect(engine.at(-1)).toEqual({ cols: 110, rows: 32 });
  mount.size(100, 30);
  expect(engine.at(-1)).toEqual({ cols: 110, rows: 32 });
  mount.size(110, 32);
  expect(engine.at(-1)).toEqual({ cols: 110, rows: 32 });
});

test("别人持有的可见终端不发尺寸：后台挂着与窗格变化都不抢", () => {
  const { mount, sent, engine, control } = setup();
  mount.size(80, 24);
  control("other", 1);
  mount.resize({ cols: 100, rows: 30 });
  mount.setVisible(false);
  mount.resize({ cols: 100, rows: 30 });
  expect(sent.filter((r) => r.kind === "resize")).toEqual([]);
  expect(engine).toEqual([{ cols: 80, rows: 24 }]);
});

test("没有输入权也没在接管时输入不写，报没发出", () => {
  const { mount, sent, posted, control } = setup();
  mount.size(80, 24);
  control("other", 1);
  mount.input(bytes("z"));
  expect(sent).toEqual([]);
  expect(posted).toContainEqual({ t: "unsent", mountId: 7, bytes: 1 });
});

// SIGO-300：每条输入都有回执。被拒的不丢：代次过期或未持有时请主线程按 ADR-0016 重新接管，回执到后按原顺序重发；
// 重发不了时报没发出（窗格里提示），不静默。

test("每条输入带按挂载递增的序号", () => {
  const { mount, control, seqs } = setup();
  mount.size(80, 24);
  control("self", 1);
  mount.input(bytes("a"));
  mount.input(bytes("b"));
  expect(seqs()).toEqual([1, 2]);
});

test("代次过期被拒：被拒那条和之后在途的输入留下，请主线程重新接管，回执到后按原顺序重发一次，新输入排在后面", () => {
  const { mount, posted, control, receipt, inputs } = setup();
  mount.size(80, 24);
  control("self", 1);
  mount.input(bytes("a"));
  mount.input(bytes("b"));
  mount.input(bytes("c"));
  receipt(1);
  receipt(2, "stale_epoch");
  // 同一代次的后一条也会被拒：它已在重发队列里，不重复请求接管。
  receipt(3, "stale_epoch");
  expect(posted.filter((message) => message.t === "retake")).toEqual([{ t: "retake", mountId: 7 }]);
  // 主线程接管之前用户又按了一个键：排在重发的后面。
  control("other", 2);
  mount.input(bytes("d"));
  mount.take(4, { cols: 80, rows: 24 });
  control("self", 3, { takeId: 4, take: "taken" });
  expect(inputs()).toEqual(["1:a", "1:b", "1:c", "3:b", "3:c", "3:d"]);
  expect(posted.some((message) => message.t === "unsent")).toBe(false);
});

test("被拒时已有接管在途：不再请求接管，排在那次回执之后重发", () => {
  const { mount, posted, control, receipt, inputs } = setup();
  mount.size(80, 24);
  control("self", 1);
  mount.input(bytes("a"));
  mount.take(2, { cols: 80, rows: 24 });
  mount.input(bytes("b"));
  receipt(1, "not_held");
  control("self", 2, { takeId: 2, take: "taken" });
  expect(inputs()).toEqual(["1:a", "2:a", "2:b"]);
  expect(posted.some((message) => message.t === "retake")).toBe(false);
});

test("重发后又被拒、写不进终端、挂载已不在：不再重试，报没发出", () => {
  const { mount, posted, control, receipt, inputs } = setup();
  mount.size(80, 24);
  control("self", 1);
  mount.input(bytes("ab"));
  receipt(1, "stale_epoch");
  mount.take(2, { cols: 80, rows: 24 });
  control("self", 2, { takeId: 2, take: "taken" });
  expect(inputs()).toEqual(["1:ab", "2:ab"]);
  receipt(2, "not_held");
  expect(posted).toContainEqual({ t: "unsent", mountId: 7, bytes: 2 });
  mount.input(bytes("xyz"));
  receipt(3, "unavailable");
  expect(posted).toContainEqual({ t: "unsent", mountId: 7, bytes: 3 });
  expect(posted.filter((message) => message.t === "retake")).toHaveLength(1);
});

test("主线程接管不了（窗格已不可见）：等重发的输入丢弃并报没发出", () => {
  const { mount, posted, control, receipt, inputs } = setup();
  mount.size(80, 24);
  control("self", 1);
  mount.input(bytes("a"));
  receipt(1, "stale_epoch");
  mount.input(bytes("bc"));
  mount.dropUnsent();
  expect(posted).toContainEqual({ t: "unsent", mountId: 7, bytes: 3 });
  control("self", 2);
  mount.input(bytes("d"));
  expect(inputs()).toEqual(["1:a", "2:d"]);
});

test("挂载结束时已发出未回执的输入结果未知（SIGO-260）：报 unknown、不报没发出，也不重放", () => {
  const { mount, posted, control, inputs } = setup();
  mount.size(80, 24);
  control("self", 1);
  mount.input(bytes("ab"));
  mount.end();
  expect(posted).toContainEqual({ t: "unknown", mountId: 7, bytes: 2 });
  expect(posted.some((message) => message.t === "unsent")).toBe(false);
  expect(inputs()).toEqual(["1:ab"]);
});

test("Companion 回执写入结果未知（outcome_unknown）：报 unknown，不重新接管也不重发", () => {
  const { mount, sent, posted, control, inputs } = setup();
  mount.size(80, 24);
  control("self", 1);
  mount.input(bytes("abc"));
  mount.receipt({
    kind: "input_receipt",
    mountId: 7,
    seq: 1,
    result: "rejected",
    reason: "outcome_unknown",
  });
  expect(posted).toContainEqual({ t: "unknown", mountId: 7, bytes: 3 });
  expect(posted.some((message) => message.t === "retake" || message.t === "unsent")).toBe(false);
  expect(inputs()).toEqual(["1:abc"]);
  expect(sent.filter((record) => record.kind === "take")).toEqual([]);
});

const png = (size: number) => ({
  t: "image" as const,
  mountId: 7,
  pasteId: 3,
  type: "image/png" as const,
  data: new Uint8Array(size),
  bracketed: false,
});
const images = (sent: UpstreamRecord[]) =>
  sent.flatMap((record) =>
    record.kind === "image" ? [[record.epoch, record.seq, record.offset, record.last]] : [],
  );

test("图片分片带序号并逐片回执；代次过期被拒时整张图放回，重新接管后从头重发一次", () => {
  const { mount, sent, posted, control, receipt } = setup();
  mount.size(80, 24);
  control("self", 2);
  mount.image(png(32 * 1024 + 1));
  expect(images(sent)).toEqual([
    [2, 1, 0, false],
    [2, 2, 32 * 1024, true],
  ]);
  receipt(1);
  receipt(2, "stale_epoch");
  expect(posted.filter((m) => m.t === "retake")).toHaveLength(1);
  // 迟到的同图回执不再算数，也不报粘贴失败。
  receipt(2, "stale_epoch");
  mount.take(4, { cols: 80, rows: 24 });
  control("self", 3, { takeId: 4, take: "taken" });
  expect(images(sent).slice(2)).toEqual([
    [3, 3, 0, false],
    [3, 4, 32 * 1024, true],
  ]);
  expect(posted.filter((m) => m.t === "paste")).toEqual([]);
});

test("图片重发后又被拒或写不进：报粘贴没写入，同图其余分片的回执不再重复报", () => {
  const { mount, posted, control, receipt } = setup();
  mount.size(80, 24);
  control("self", 2);
  mount.image(png(32 * 1024 + 1));
  receipt(1, "unavailable");
  receipt(2, "unavailable");
  expect(posted.filter((m) => m.t === "paste")).toEqual([
    { t: "paste", mountId: 7, pasteId: 3, result: "rejected" },
  ]);
  expect(posted.filter((m) => m.t === "retake")).toEqual([]);
});

afterEach(() => {
  vi.useRealTimers();
});

test("接管回执迟迟不到：超时后排队的输入报没发出，迟到的 taken 不再把它们发出去", () => {
  vi.useFakeTimers();
  const { mount, posted, control, inputs } = setup();
  mount.size(80, 24);
  control("none", 1);
  mount.take(1, { cols: 120, rows: 40 });
  mount.input(bytes("ab"));
  vi.advanceTimersByTime(TAKE_RECEIPT_TIMEOUT_MS - 1);
  expect(posted.filter((m) => m.t === "unsent")).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(posted.filter((m) => m.t === "unsent")).toEqual([{ t: "unsent", mountId: 7, bytes: 2 }]);
  control("self", 2, { takeId: 1, take: "taken" });
  expect(inputs()).toEqual([]);
});

test("回执按时到达时不触发超时", () => {
  vi.useFakeTimers();
  const { mount, posted, control } = setup();
  mount.size(80, 24);
  control("none", 1);
  mount.take(1, { cols: 120, rows: 40 });
  mount.input(bytes("a"));
  control("self", 2, { takeId: 1, take: "taken" });
  vi.advanceTimersByTime(TAKE_RECEIPT_TIMEOUT_MS * 2);
  expect(posted.filter((m) => m.t === "unsent")).toEqual([]);
});

test("打开挂载：按可见性发 mount 记录", () => {
  const { mount, sent } = setup();
  mount.open();
  expect(sent).toEqual([{ kind: "mount", mountId: 7, visible: true, reference: REFERENCE }]);
});

test("引擎重建后重新挂流：卸下再挂上同一挂载，旧流迟到的 unmounted 与输出不算数，持有过的请主线程重新接管", () => {
  const { mount, sent, posted, control } = setup();
  mount.open();
  mount.size(80, 24);
  control("self", 2);
  sent.length = 0;
  mount.restart();
  expect(sent).toEqual([
    { kind: "unmount", mountId: 7 },
    { kind: "mount", mountId: 7, visible: true, reference: REFERENCE },
  ]);
  // 旧流的字节不写进重建后的空白终端。
  expect(mount.accepts("output")).toBe(false);
  // 卸下的回复被吞掉，挂载照旧在。
  expect(mount.unmounted()).toBe(false);
  expect(mount.accepts("output")).toBe(true);
  // 新流的第一条控制：本端不再持有，请主线程按 ADR-0016 重新接管。
  control("none", 1);
  expect(posted.filter((m) => m.t === "retake")).toHaveLength(1);
  // 之后的 unmounted 是真的。
  expect(mount.unmounted()).toBe(true);
});

test("引擎重建时本端没持有：重新挂流后不请求接管", () => {
  const { mount, posted, control } = setup();
  mount.open();
  mount.size(80, 24);
  control("other", 2);
  mount.restart();
  mount.unmounted();
  control("other", 1);
  expect(posted.filter((m) => m.t === "retake")).toEqual([]);
});
