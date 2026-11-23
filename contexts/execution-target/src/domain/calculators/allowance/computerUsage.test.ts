import { describe, expect, it } from "vitest";

import {
  computerAllowanceNotice,
  computerMinutesToday,
  type ComputerAccessView,
  type ComputerUsageView,
} from "./computerUsage";

const RESETS_AT = "2026-11-11T00:00:00.000Z";

const USAGE: ComputerUsageView = {
  exhausted: false,
  resetsAt: RESETS_AT,
  computerRunSecondsToday: "0",
};

function view(mode: "hosted" | "byok", usage: Partial<ComputerUsageView> = {}): ComputerAccessView {
  return { mode, usage: { ...USAGE, ...usage } };
}

describe("computerMinutesToday：用量页「今日云电脑运行 N 分钟」", () => {
  it("没跑过 = 0；不足一分钟进一；整分钟不进", () => {
    expect(computerMinutesToday(USAGE)).toBe(0);
    expect(computerMinutesToday({ ...USAGE, computerRunSecondsToday: "0.4" })).toBe(1);
    expect(computerMinutesToday({ ...USAGE, computerRunSecondsToday: "1380" })).toBe(23);
    expect(computerMinutesToday({ ...USAGE, computerRunSecondsToday: "1380.001" })).toBe(24);
  });

  it("没有云电脑权益（null）→ null，不显示", () => {
    expect(computerMinutesToday({ ...USAGE, computerRunSecondsToday: null })).toBeNull();
  });
});

describe("computerAllowanceNotice：线程里云电脑场景的 Usage 已用尽卡", () => {
  it("BYOK + 耗尽 → 出卡，带重置时刻（对话不受影响，不锁输入栏）", () => {
    expect(computerAllowanceNotice(view("byok", { exhausted: true }))).toEqual({
      resetsAt: RESETS_AT,
    });
  });

  it("托管耗尽走「回答」场景的阻断卡，这里不出", () => {
    expect(computerAllowanceNotice(view("hosted", { exhausted: true }))).toBeNull();
  });

  it("没耗尽 / 没有云电脑权益 / 还没拿到用量 → 不出", () => {
    expect(computerAllowanceNotice(view("byok"))).toBeNull();
    expect(
      computerAllowanceNotice(view("byok", { exhausted: true, computerRunSecondsToday: null })),
    ).toBeNull();
    expect(computerAllowanceNotice(undefined)).toBeNull();
  });
});
