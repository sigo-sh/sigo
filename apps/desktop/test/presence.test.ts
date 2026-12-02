import type { HandoffPresence } from "@sigo/terminals/contract";
import { expect, test } from "vitest";

import { trackPresence, type IdleState } from "../src/presence.ts";

// 接力用的「已离开」判定：锁屏 / 睡眠 / 空闲算离开，解锁 / 唤醒后活动 / 恢复活动算回来。
// 起步时按当时的空闲状态先报一次（下面以 active 起步的用例里，第一项 false 就是这次）。

function start(initial: IdleState = "active") {
  let state = initial;
  const changes: boolean[] = [];
  const presence = trackPresence(
    ({ away }: HandoffPresence) => changes.push(away),
    () => state,
  );
  return {
    presence,
    changes,
    set(next: IdleState) {
      state = next;
    },
  };
}

test("没设锁屏的睡眠：唤醒时系统已活动就算回来", () => {
  const { presence, changes } = start();
  presence.suspend();
  expect(changes).toEqual([false, true]);
  // 唤醒：没有解锁事件，空闲状态一直是 active。
  presence.resume();
  expect(changes).toEqual([false, true, false]);
  presence.poll();
  expect(changes).toEqual([false, true, false]);
});

test("带锁屏的睡眠：唤醒时仍锁屏不算回来，解锁才回来", () => {
  const { presence, changes, set } = start();
  presence.suspend();
  set("locked");
  presence.resume();
  expect(changes).toEqual([false, true]);
  set("active");
  presence.unlockScreen();
  expect(changes).toEqual([false, true, false]);
});

test("空闲超时算离开、恢复活动算回来；状态不变不重复回调", () => {
  const { presence, changes, set } = start();
  presence.poll();
  expect(changes).toEqual([false]);
  set("idle");
  presence.poll();
  presence.poll();
  set("active");
  presence.poll();
  expect(changes).toEqual([false, true, false]);
});

test("锁屏期间空闲状态没变：不会盖掉锁屏结论", () => {
  const { presence, changes } = start();
  presence.lockScreen();
  presence.poll();
  expect(changes).toEqual([false, true]);
});

test("启动时电脑已空闲或锁屏：起步就报离开，不写死在场", () => {
  expect(start("idle").changes).toEqual([true]);
  expect(start("locked").changes).toEqual([true]);
  expect(start("active").changes).toEqual([false]);
  expect(start("unknown").changes).toEqual([false]);
});

test("以锁屏起步：解锁后算回来", () => {
  const { presence, changes, set } = start("locked");
  set("active");
  presence.unlockScreen();
  expect(changes).toEqual([true, false]);
});

test("系统睡眠与唤醒事件无论是否锁屏都会通知电源回调", () => {
  let state: IdleState = "locked";
  const powerEvents: string[] = [];
  const presence = trackPresence(
    () => undefined,
    () => state,
    (event) => powerEvents.push(event),
  );
  presence.suspend();
  // 唤醒时即使仍处于锁屏，也必须通知 Companion 复核本机 core 会话。
  presence.resume();
  state = "active";
  presence.unlockScreen();
  expect(powerEvents).toEqual(["suspend", "resume"]);
});
