import { CoreSessions } from "@sigo/environment/server";
import type { ControlHolder, TerminalControlEvent } from "@sigo/terminals/contract";
import { TerminalControl } from "@sigo/terminals/server";
import { expect, test } from "vitest";

// 在场投影（SIGO-115）：TerminalControl 按查看流记下谁在看某个终端，随控制事件告诉每条流「除了自己还有谁」，
// 并把本实例的查看者告诉同机另一方（桌面宿主 ↔ Companion）。这里不接 core：查看流的登记不碰 core。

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

test("本实例的查看者告诉同机另一方，转告来的查看者出现在本实例各流的投影里，不再转回去", () => {
  const announced: { address: string; viewers: ControlHolder[] }[] = [];
  const terminals = control({
    onViewersChange: ({ address }, viewers) => announced.push({ address, viewers }),
  });
  const desktop = stream();
  const stop = terminals.watch(REFERENCE, "window", desktop.publish);
  expect(announced).toEqual([{ address: "t1", viewers: [{ kind: "computer" }] }]);

  // Companion 转告手机在看：桌面这条流看到手机，但不会把手机当成本机查看者再转回去。
  terminals.setRemoteViewers(REFERENCE, [PHONE]);
  expect(desktop.last()?.viewers).toEqual([PHONE]);
  expect(announced).toHaveLength(1);
  // 同样的转告不重复发事件。
  const count = desktop.events.length;
  terminals.setRemoteViewers(REFERENCE, [PHONE]);
  expect(desktop.events).toHaveLength(count);

  terminals.setRemoteViewers(REFERENCE, []);
  expect(desktop.last()).not.toHaveProperty("viewers");

  stop();
  expect(announced.at(-1)).toEqual({ address: "t1", viewers: [] });
});

test("先转告、后打开的流也能看到转告来的查看者；别的终端不受影响", () => {
  const terminals = control();
  terminals.setRemoteViewers(REFERENCE, [{ kind: "computer" }]);
  const phone = stream();
  const other = stream();
  terminals.watch(REFERENCE, "phone-session", phone.publish, PHONE);
  terminals.watch({ ...REFERENCE, address: "t2" }, "phone-session", other.publish, PHONE);
  expect(phone.last()?.viewers).toEqual([{ kind: "computer" }]);
  expect(other.last()).not.toHaveProperty("viewers");
});
