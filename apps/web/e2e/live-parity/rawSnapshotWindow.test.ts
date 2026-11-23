import { describe, expect, it } from "vitest";

import { selectRawSnapshotWindow, type TimedSnapshot } from "./rawSnapshotWindow";

describe("selectRawSnapshotWindow", () => {
  it("保留采样开始前最后一帧与窗口内新帧，不把更早历史值扩进容差", () => {
    const snapshots: readonly TimedSnapshot<string>[] = [
      { snapshot: "older", receivedAt: 6_000 },
      { snapshot: "rendered-at-start", receivedAt: 8_500 },
      { snapshot: "arrived-during-read", receivedAt: 10_200 },
      { snapshot: "future", receivedAt: 10_600 },
    ];

    expect(selectRawSnapshotWindow(snapshots, 10_000, 10_500, 1_000)).toEqual([
      "rendered-at-start",
      "arrived-during-read",
    ]);
  });

  it("采样前最后一帧即使早于固定时限，也仍是页面当前展示真值", () => {
    const snapshots: readonly TimedSnapshot<string>[] = [
      { snapshot: "stale", receivedAt: 4_000 },
      { snapshot: "arrived-during-read", receivedAt: 10_200 },
    ];

    expect(selectRawSnapshotWindow(snapshots, 10_000, 10_500, 1_000)).toEqual([
      "stale",
      "arrived-during-read",
    ]);
  });

  it("同时保留传播宽限期之前的最后一帧，覆盖 WS 已到但 RAF 尚未渲染的时序", () => {
    const snapshots: readonly TimedSnapshot<string>[] = [
      { snapshot: "rendered-before-grace", receivedAt: 8_500 },
      { snapshot: "received-during-grace", receivedAt: 9_500 },
      { snapshot: "arrived-during-read", receivedAt: 10_200 },
    ];

    expect(selectRawSnapshotWindow(snapshots, 10_000, 10_500, 1_000)).toEqual([
      "rendered-before-grace",
      "received-during-grace",
      "arrived-during-read",
    ]);
  });
});
