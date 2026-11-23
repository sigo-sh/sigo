import { describe, expect, it } from "vitest";

import { renewalNoticeLiveDeployments } from "./liveDeploymentReport";

// 委托续期提醒注明依赖它的实盘部署数（SIGLA-2152，spec §12 第 9 条）：strategy 调 `readiness` 时顺带报「运行中 + 暂停中」的实盘
// 部署数，Bot 存最新一次。只要还有实盘部署，strategy 每根收盘（最长 1d）都会报一次，所以 26 小时内报过的数才算准；更旧的当不知道。

const NOW = Date.parse("2026-11-13T08:00:00.000Z");
const HOUR = 3_600_000;
const at = (ms: number) => new Date(ms).toISOString();

describe("renewalNoticeLiveDeployments", () => {
  it("26 小时内报过、大于 0：提醒里带上这个数", () => {
    expect(renewalNoticeLiveDeployments({ count: 2, reportedAt: at(NOW - HOUR) }, NOW)).toBe(2);
    expect(renewalNoticeLiveDeployments({ count: 1, reportedAt: at(NOW - 26 * HOUR) }, NOW)).toBe(
      1,
    );
  });

  it("0 个、没报过、报得太久（超过 26 小时）：不提", () => {
    expect(renewalNoticeLiveDeployments({ count: 0, reportedAt: at(NOW) }, NOW)).toBeNull();
    expect(renewalNoticeLiveDeployments(null, NOW)).toBeNull();
    expect(
      renewalNoticeLiveDeployments({ count: 3, reportedAt: at(NOW - 26 * HOUR - 1) }, NOW),
    ).toBeNull();
  });
});
