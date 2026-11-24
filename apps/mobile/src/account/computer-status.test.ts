import { describe, expect, test } from "vitest";

import { computerStatus } from "./computer-status.ts";

const NOW = Date.parse("2026-11-25T12:00:00Z");

describe("「我的电脑」行的状态文字（IOSSettings 画板）", () => {
  test("在线的电脑经中继端到端加密", () => {
    expect(computerStatus({ online: true, lastSeenAt: null }, NOW)).toBe(
      "在线 · 中继 · 端到端加密",
    );
  });

  test("离线按最近在线时间显示分钟、小时、天", () => {
    expect(computerStatus({ online: false, lastSeenAt: new Date(NOW - 5 * 60_000) }, NOW)).toBe(
      "离线 5 分钟",
    );
    expect(computerStatus({ online: false, lastSeenAt: new Date(NOW - 3 * 3_600_000) }, NOW)).toBe(
      "离线 3 小时",
    );
    expect(computerStatus({ online: false, lastSeenAt: new Date(NOW - 3 * 86_400_000) }, NOW)).toBe(
      "离线 3 天",
    );
  });

  test("从未上线或刚断开只写离线", () => {
    expect(computerStatus({ online: false, lastSeenAt: null }, NOW)).toBe("离线");
    expect(computerStatus({ online: false, lastSeenAt: new Date(NOW - 10_000) }, NOW)).toBe("离线");
  });
});
