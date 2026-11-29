import { describe, expect, it } from "vitest";

import { takeoverConflictMessage, takeoverFailureMessage } from "./terminal-takeover.ts";

describe("takeoverConflictMessage", () => {
  it("本地 Host 仲裁前已写入：说明输入已进终端，不再发第二遍", () => {
    expect(takeoverConflictMessage(true)).toBe(
      "输入权刚被别的设备占用了。这次输入已经写进终端，不会再发第二遍；要接着输入，请先在这边重新接管。",
    );
  });

  it("远程 Host 等租约：说明输入没有发出", () => {
    expect(takeoverConflictMessage(false)).toBe(
      "输入权刚被别的设备占用了。这次输入没有发出；要接着输入，请先在这边重新接管。",
    );
  });

  it("分不清路径时按没发出说，不诱导重复输入", () => {
    expect(takeoverConflictMessage(undefined)).toContain("这次输入没有发出");
  });
});

describe("takeoverFailureMessage", () => {
  it("409 用冲突文案", () => {
    expect(takeoverFailureMessage(true, true)).toBe(takeoverConflictMessage(true));
    expect(takeoverFailureMessage(true, false)).toBe(takeoverConflictMessage(false));
  });

  it("其他失败请用户重试", () => {
    expect(takeoverFailureMessage(false, true)).toBe("没能取得输入权，请重试。");
  });
});
