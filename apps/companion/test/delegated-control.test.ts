import { CoreSessions } from "@sigo/environment/server";
import type { ControlHolder, TerminalControlEvent } from "@sigo/terminals/contract";
import { TerminalControl } from "@sigo/terminals/server";
import { expect, test } from "vitest";

// 委托接管（SIGO-180）：桌面的终端 Host 在自己的 core 连接上写输入与尺寸，Companion 只仲裁——推进代次、
// 记接管者、推在场投影、收回别处的持有，不开 active 流。这里的 CoreSessions 一碰 core 就抛错：委托接管不连 core。

const REFERENCE = { environmentId: "env", coreId: "core-a", address: "t1" };
const COMPUTER: ControlHolder = { kind: "computer" };
const GRID = { cols: 100, rows: 30 };

function control() {
  const sessions = new CoreSessions(() => {
    throw new Error("委托接管不该连 core。");
  });
  return new TerminalControl(sessions, "env");
}

function stream() {
  const events: TerminalControlEvent[] = [];
  return {
    events,
    publish: (event: TerminalControlEvent) => events.push(event),
    last: () => events.at(-1)!,
  };
}

test("委托接管不连 core 就给回执：自己看到 self，别的查看者看到这台电脑在操作", async () => {
  const terminals = control();
  const window = stream();
  const browser = stream();
  terminals.watch(REFERENCE, "window", window.publish);
  terminals.watch(REFERENCE, "browser", browser.publish);
  const before = window.last();

  const seen = window.events.length;
  const receipt = await terminals.take("window", before, GRID, COMPUTER, { delegated: true });
  if (typeof receipt === "string") throw new Error(receipt);
  expect(receipt.generation).not.toBe(before.generation);
  // 一次发布直接是 self：中间不出现新代次的「无人操作」（委托方会据此放开 Host 的通道）。
  expect(window.events.slice(seen).map(({ owner }) => owner)).toEqual(["self"]);
  expect(window.last()).toMatchObject({ owner: "self", generation: receipt.generation });
  expect(browser.last()).toMatchObject({ owner: "other", holder: COMPUTER });

  // 输入字节不经 Companion：委托租约上的 HTTP 输入不被接受。
  expect(
    terminals.write("window", { ...window.last(), ...receipt }, { kind: "data", data: "YQ==" }),
  ).not.toBe("accepted");
});

test("别处接管后，原来的委托方收到不再持有的控制事件（渲染端据此让 Host 放开）", async () => {
  const terminals = control();
  const window = stream();
  const browser = stream();
  terminals.watch(REFERENCE, "window", window.publish);
  terminals.watch(REFERENCE, "browser", browser.publish);
  const first = await terminals.take("window", window.last(), GRID, COMPUTER, { delegated: true });
  if (typeof first === "string") throw new Error(first);

  const second = await terminals.take("browser", browser.last(), GRID, COMPUTER, {
    delegated: true,
  });
  if (typeof second === "string") throw new Error(second);
  expect(window.last()).toMatchObject({ owner: "other", generation: second.generation });
  expect(browser.last()).toMatchObject({ owner: "self" });
  // 旧回执作废。
  expect(terminals.noteActivity("window", { ...window.last(), ...first })).toBe("conflict");
});

test("窗格隐藏时挂起委托租约，回到前台再接管不连 core、给新回执", async () => {
  const terminals = control();
  const window = stream();
  terminals.watch(REFERENCE, "window", window.publish);
  const streamId = window.last().streamId;
  terminals.setVisibility("window", streamId, 1, true);
  const taken = await terminals.take("window", window.last(), GRID, COMPUTER, { delegated: true });
  if (typeof taken === "string") throw new Error(taken);

  terminals.setVisibility("window", streamId, 2, false);
  expect(window.last().owner).toBe("none");
  terminals.setVisibility("window", streamId, 3, true);
  const resumed = await terminals.take("window", window.last(), GRID, COMPUTER, {
    delegated: true,
  });
  if (typeof resumed === "string") throw new Error(resumed);
  expect(resumed.receipt).not.toBe(taken.receipt);
  expect(window.last()).toMatchObject({ owner: "self", generation: resumed.generation });
});

test("委托期间的输入记录：有效回执更新「谁处理了」，过期回执不算", async () => {
  const terminals = control();
  const window = stream();
  terminals.watch(REFERENCE, "window", window.publish);
  const receipt = await terminals.take("window", window.last(), GRID, COMPUTER, {
    delegated: true,
  });
  if (typeof receipt === "string") throw new Error(receipt);
  const since = Date.now() + 1;
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(terminals.handlerSince(REFERENCE, since)).toBeNull();
  expect(terminals.noteActivity("window", { ...window.last(), ...receipt })).toBe("accepted");
  expect(terminals.handlerSince(REFERENCE, since)).toMatchObject({ holder: COMPUTER, input: null });
  expect(terminals.noteActivity("window", { ...window.last(), receipt: crypto.randomUUID() })).toBe(
    "conflict",
  );
});
