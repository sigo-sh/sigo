import type { ControlHolder, ControlRecord, UpstreamRecord } from "@sigo/terminals/contract";
import { expect, test } from "vitest";

import { ChannelMount } from "./channel-mount.ts";
import type { FromChannel } from "./channel-protocol.ts";

// 数据通道 worker 里一个挂载的接管与尺寸（SIGO-291，ADR-0016 修订）：接管加 RESIZE 一条记录发出、不等回执，
// 本地画面当场按新尺寸 reflow；代次确认前的输入排队，确认后按原顺序带新代次发出。
// 断言只看挂载对外的三样效果：发给 Companion 的上行记录、回主线程的消息、本地引擎的网格。

const other: ControlHolder = { kind: "device", name: "手机" };

function setup() {
  const sent: UpstreamRecord[] = [];
  const posted: FromChannel[] = [];
  const engine: { cols: number; rows: number }[] = [];
  const mount = new ChannelMount(7, true, {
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
  const inputs = () =>
    sent.flatMap((record) =>
      record.kind === "input" ? [`${record.epoch}:${new TextDecoder().decode(record.data)}`] : [],
    );
  const grids = () => posted.flatMap((m) => (m.t === "grid" ? [[m.cols, m.rows]] : []));
  return { mount, sent, posted, engine, control, inputs, grids };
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
