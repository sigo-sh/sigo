import { describe, expect, it } from "vitest";

import {
  DESKTOP_CONFIRM_ESCALATE_MS,
  DESKTOP_CONFIRM_WAIT_MS,
  desktopConfirmationEvent,
  desktopConfirmationWakeAt,
  startDesktopConfirmation,
  type DesktopConfirmationEffect,
  type DesktopConfirmationRoute,
} from "./desktopConfirmationRoute";

const T0 = 1_000_000;

function run(
  start: ReturnType<typeof startDesktopConfirmation>,
  ...steps: [Parameters<typeof desktopConfirmationEvent>[1], number][]
): { state: DesktopConfirmationRoute; effects: DesktopConfirmationEffect[] } {
  let { state } = start;
  const effects = [...start.effects];
  for (const [event, now] of steps) {
    const next = desktopConfirmationEvent(state, event, now);
    state = next.state;
    effects.push(...next.effects);
  }
  return { state, effects };
}

describe("动作确认路由（规格 §4.2，ADR-0274 §3）", () => {
  it("屏幕未锁：先弹电脑；20 s 没人点才推所有审批手机", () => {
    const start = startDesktopConfirmation({ approvers: 2, routine: false, now: T0 });
    expect(start.effects).toEqual([{ type: "show_desktop" }]);
    expect(desktopConfirmationWakeAt(start.state)).toBe(T0 + DESKTOP_CONFIRM_ESCALATE_MS);

    const early = desktopConfirmationEvent(
      start.state,
      { type: "tick" },
      T0 + DESKTOP_CONFIRM_ESCALATE_MS - 1,
    );
    expect(early.effects).toEqual([]);

    const escalated = desktopConfirmationEvent(
      early.state,
      { type: "tick" },
      T0 + DESKTOP_CONFIRM_ESCALATE_MS,
    );
    expect(escalated.effects).toEqual([{ type: "push_phones" }]);
    // 推过就不再推；下一次醒来 = 5 分钟到期。
    expect(desktopConfirmationWakeAt(escalated.state)).toBe(T0 + DESKTOP_CONFIRM_WAIT_MS);
    const again = desktopConfirmationEvent(escalated.state, { type: "tick" }, T0 + 60_000);
    expect(again.effects).toEqual([]);
  });

  it("屏幕未锁且没有审批手机：只在电脑上等，20 s 不转推", () => {
    const start = startDesktopConfirmation({ approvers: 0, routine: false, now: T0 });
    expect(desktopConfirmationWakeAt(start.state)).toBe(T0 + DESKTOP_CONFIRM_WAIT_MS);
    const { effects } = run(start, [{ type: "tick" }, T0 + DESKTOP_CONFIRM_ESCALATE_MS]);
    expect(effects).toEqual([{ type: "show_desktop" }]);
  });

  it("屏幕已锁：直接推手机，不再等 20 s", () => {
    const { state, effects } = run(
      startDesktopConfirmation({ approvers: 1, routine: false, now: T0 }),
      [{ type: "locked" }, T0 + 5],
    );
    expect(effects).toEqual([{ type: "show_desktop" }, { type: "push_phones" }]);
    expect(state.status).toBe("waiting");
  });

  it("锁屏且没有审批手机：当场回 user_away", () => {
    const { state, effects } = run(
      startDesktopConfirmation({ approvers: 0, routine: false, now: T0 }),
      [{ type: "locked" }, T0 + 5],
    );
    expect(effects.at(-1)).toEqual({ type: "resolve", outcome: "user_away", by: null });
    expect(state.status).toBe("resolved");
  });

  it("Routine 来源：直接推手机；没有审批手机回 user_away（§6）", () => {
    expect(startDesktopConfirmation({ approvers: 1, routine: true, now: T0 }).effects).toEqual([
      { type: "push_phones" },
    ]);
    expect(startDesktopConfirmation({ approvers: 0, routine: true, now: T0 }).effects).toEqual([
      { type: "resolve", outcome: "user_away", by: null },
    ]);
  });

  it("总等待 5 分钟：到期回 timeout，并关掉电脑上的窗", () => {
    const { state, effects } = run(
      startDesktopConfirmation({ approvers: 1, routine: false, now: T0 }),
      [{ type: "tick" }, T0 + DESKTOP_CONFIRM_ESCALATE_MS],
      [{ type: "tick" }, T0 + DESKTOP_CONFIRM_WAIT_MS],
    );
    expect(effects.slice(-2)).toEqual([
      { type: "close_desktop" },
      { type: "resolve", outcome: "timeout", by: null },
    ]);
    expect(state.status).toBe("resolved");
    expect(desktopConfirmationWakeAt(state)).toBeNull();
  });

  it("截止时刻可以更早（DO 给的 deadline）", () => {
    const start = startDesktopConfirmation({
      approvers: 1,
      routine: false,
      now: T0,
      deadline: T0 + 10_000,
    });
    expect(desktopConfirmationWakeAt(start.state)).toBe(T0 + 10_000);
    const { effects } = run(start, [{ type: "tick" }, T0 + 10_000]);
    expect(effects.at(-1)).toEqual({ type: "resolve", outcome: "timeout", by: null });
  });

  it("先到先生效：手机先允许 → 关电脑窗；之后电脑上的结论不算", () => {
    const { state, effects } = run(
      startDesktopConfirmation({ approvers: 1, routine: false, now: T0 }),
      [{ type: "tick" }, T0 + DESKTOP_CONFIRM_ESCALATE_MS],
      [{ type: "decision", by: "phone", decision: "allow" }, T0 + 30_000],
      [{ type: "decision", by: "desktop", decision: "deny" }, T0 + 30_001],
    );
    expect(effects.slice(-2)).toEqual([
      { type: "close_desktop" },
      { type: "resolve", outcome: "allowed", by: "phone" },
    ]);
    expect(state.outcome).toEqual({ outcome: "allowed", by: "phone" });
  });

  it("先到先生效：电脑先拒绝 → 手机后来的允许不算", () => {
    const { state, effects } = run(
      startDesktopConfirmation({ approvers: 1, routine: false, now: T0 }),
      [{ type: "tick" }, T0 + DESKTOP_CONFIRM_ESCALATE_MS],
      [{ type: "decision", by: "desktop", decision: "deny" }, T0 + 25_000],
      [{ type: "decision", by: "phone", decision: "allow" }, T0 + 25_001],
    );
    // 电脑窗是自己关的，不再发 close_desktop。
    expect(effects.slice(-1)).toEqual([{ type: "resolve", outcome: "denied", by: "desktop" }]);
    expect(state.outcome).toEqual({ outcome: "denied", by: "desktop" });
  });

  it("没推过手机时手机的结论不认（20 s 前不可能有合法的手机批准）", () => {
    const { state, effects } = run(
      startDesktopConfirmation({ approvers: 1, routine: false, now: T0 }),
      [{ type: "decision", by: "phone", decision: "allow" }, T0 + 1_000],
    );
    expect(effects).toEqual([{ type: "show_desktop" }]);
    expect(state.status).toBe("waiting");
  });

  it("电脑窗自己到期（main 回 expired）：手机还在等就继续等，没推过手机就超时", () => {
    const pushed = run(
      startDesktopConfirmation({ approvers: 1, routine: false, now: T0 }),
      [{ type: "tick" }, T0 + DESKTOP_CONFIRM_ESCALATE_MS],
      [{ type: "desktop_closed" }, T0 + 60_000],
    );
    expect(pushed.state.status).toBe("waiting");
    const alone = run(startDesktopConfirmation({ approvers: 0, routine: false, now: T0 }), [
      { type: "desktop_closed" },
      T0 + 60_000,
    ]);
    expect(alone.effects.at(-1)).toEqual({ type: "resolve", outcome: "timeout", by: null });
  });
});
