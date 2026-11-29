import { CoreSessions } from "@sigo/environment/server";
import type { ControlHolder, TerminalControlEvent } from "@sigo/terminals/contract";
import { TerminalControl } from "@sigo/terminals/server";
import { expect, test } from "vitest";

// 在场投影（SIGO-115）：TerminalControl 按查看流记下谁在看某个终端，随控制事件告诉每条流「除了自己还有谁」，
// 桌面窗口、本机浏览器与设备都是同一个 Companion 的查看者。这里不接 core：查看流的登记不碰 core。

const REFERENCE = { environmentId: "env", coreId: "core-a", address: "t1" };
const PHONE: ControlHolder = { kind: "device", name: "Ada 的 iPhone" };
const LAPTOP: ControlHolder = { kind: "device", name: "MacBook Pro" };

function control(options?: ConstructorParameters<typeof TerminalControl>[2]) {
  const sessions = new CoreSessions(() => {
    throw new Error("这个测试不连 core。");
  });
  return new TerminalControl(sessions, "env", options);
}

function stream() {
  const events: TerminalControlEvent[] = [];
  return {
    events,
    publish: (event: TerminalControlEvent) => events.push(event),
    last: () => events.at(-1),
  };
}

test("每条流看到的是别的会话，同一会话的多条流只算一个，关掉后从投影里消失", () => {
  const terminals = control();
  const phone = stream();
  const laptop = stream();
  const laptopAgain = stream();
  const stopPhone = terminals.watch(REFERENCE, "phone-session", phone.publish, PHONE);
  expect(phone.last()).not.toHaveProperty("viewers");

  const stopLaptop = terminals.watch(REFERENCE, "laptop-session", laptop.publish, LAPTOP);
  const stopLaptopAgain = terminals.watch(REFERENCE, "laptop-session", laptopAgain.publish, LAPTOP);
  expect(phone.last()?.viewers).toEqual([LAPTOP]);
  expect(laptop.last()?.viewers).toEqual([PHONE]);
  expect(laptopAgain.last()?.viewers).toEqual([PHONE]);

  // 在场变化不推进代次：进行中的接管仍按原版本生效。
  expect(phone.events.map(({ generation }) => generation)).toEqual(
    phone.events.map(() => phone.events[0]?.generation),
  );

  stopLaptop();
  expect(phone.last()?.viewers).toEqual([LAPTOP]);
  stopLaptopAgain();
  expect(phone.last()).not.toHaveProperty("viewers");
  // 重复关同一条流不会再发事件。
  const count = phone.events.length;
  stopLaptopAgain();
  expect(phone.events).toHaveLength(count);
  stopPhone();
});

test("只有设备的查看流算「设备在看」，并在打开时报出查看者身份；别的终端不受影响", () => {
  const opened: ControlHolder[] = [];
  const terminals = control({ onObserve: (_target, viewer) => opened.push(viewer) });
  const stopDesktop = terminals.watch(REFERENCE, "window", stream().publish);
  expect(terminals.isObservedByDevice(REFERENCE)).toBe(false);

  const phone = stream();
  const stopPhone = terminals.watch(REFERENCE, "phone-session", phone.publish, PHONE);
  expect(terminals.isObservedByDevice(REFERENCE)).toBe(true);
  expect(terminals.isObservedByDevice({ ...REFERENCE, address: "t2" })).toBe(false);
  // 本机主人与手机在同一个裁决者下：手机看到「这台电脑」在看。
  expect(phone.last()?.viewers).toEqual([{ kind: "computer" }]);
  expect(opened).toEqual([{ kind: "computer" }, PHONE]);

  stopPhone();
  expect(terminals.isObservedByDevice(REFERENCE)).toBe(false);
  stopDesktop();
});

test("后台查看流不计入在场和接力，旧的可见性请求不能撤回新选择", async () => {
  const opened: ControlHolder[] = [];
  const terminals = control({ onObserve: (_target, viewer) => opened.push(viewer) });
  const phone = stream();
  const desktop = stream();
  const stopDesktop = terminals.watch(REFERENCE, "window", desktop.publish);
  const stopPhone = terminals.watch(REFERENCE, "phone", phone.publish, PHONE, false);
  try {
    const initial = phone.last()!;
    expect(desktop.last()?.viewers).toBeUndefined();
    expect(terminals.isObservedByDevice(REFERENCE)).toBe(false);
    expect(opened).toEqual([{ kind: "computer" }]);
    expect(terminals.setVisibility("window", initial.streamId, 1, true)).toBeUndefined();
    expect(terminals.setVisibility("phone", initial.streamId, 2, true)?.visibilityRevision).toBe(2);
    expect(terminals.setVisibility("phone", initial.streamId, 1, false)?.visibilityRevision).toBe(
      2,
    );
    expect(desktop.last()?.viewers).toEqual([PHONE]);
    expect(terminals.isObservedByDevice(REFERENCE)).toBe(true);
    terminals.setVisibility("phone", initial.streamId, 3, false);
    expect(desktop.last()?.viewers).toBeUndefined();
    expect(terminals.isObservedByDevice(REFERENCE)).toBe(false);
    await expect(terminals.take("phone", initial, { cols: 80, rows: 24 }, PHONE)).resolves.toBe(
      "conflict",
    );
    expect(opened).toEqual([{ kind: "computer" }, PHONE]);
  } finally {
    stopPhone();
    stopDesktop();
  }
});
