import { expect, test } from "vitest";

import type { DesktopPresence } from "../src/companion-messages.ts";
import { trackPresence, type IdleState } from "../src/presence.ts";

// 接力用的「已离开」判定：锁屏 / 睡眠 / 空闲算离开，解锁 / 唤醒后活动 / 恢复活动算回来。

function start(initial: IdleState = "active") {
  let state = initial;
  const changes: boolean[] = [];
  const presence = trackPresence(
    ({ away }: DesktopPresence) => changes.push(away),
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
  expect(changes).toEqual([true]);
  // 唤醒：没有解锁事件，空闲状态一直是 active。
  presence.resume();
  expect(changes).toEqual([true, false]);
  presence.poll();
  expect(changes).toEqual([true, false]);
});

test("带锁屏的睡眠：唤醒时仍锁屏不算回来，解锁才回来", () => {
  const { presence, changes, set } = start();
  presence.suspend();
  set("locked");
  presence.resume();
  expect(changes).toEqual([true]);
  set("active");
  presence.unlockScreen();
  expect(changes).toEqual([true, false]);
});

test("空闲超时算离开、恢复活动算回来；状态不变不重复回调", () => {
  const { presence, changes, set } = start();
  presence.poll();
  expect(changes).toEqual([]);
  set("idle");
  presence.poll();
  presence.poll();
  set("active");
  presence.poll();
  expect(changes).toEqual([true, false]);
});

test("锁屏期间空闲状态没变：不会盖掉锁屏结论", () => {
  const { presence, changes } = start();
  presence.lockScreen();
  presence.poll();
  expect(changes).toEqual([true]);
});
