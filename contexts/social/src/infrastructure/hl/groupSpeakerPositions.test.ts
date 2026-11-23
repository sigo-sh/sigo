import { describe, expect, it, vi } from "vitest";

import {
  createGroupSpeakerPositionReader,
  groupSpeakerPositionsOf,
  type GroupSpeakerInfoPort,
} from "./groupSpeakerPositions";

const RAW = {
  marginSummary: {},
  assetPositions: [
    {
      position: {
        coin: "BTC",
        szi: "0.25",
        entryPx: "60000",
        positionValue: "15000",
        leverage: { type: "cross", value: 5 },
      },
    },
    {
      // 没有 positionValue：按 |size| × entryPx 兜（这里只是原样带上，比较在 domain 做）。
      position: { coin: "ETH", szi: "-1.5", entryPx: "2000", leverage: { value: 3 } },
    },
    { position: { coin: "DOGE" } },
    {},
  ],
};

function address(index: number): string {
  return `0x${String(index).padStart(2, "0")}`;
}

describe("群发言者持仓解码（SIGLA-2295）", () => {
  it("只取要用的字段；坏项丢掉；容忍 { clearinghouseState } 包一层", () => {
    expect(groupSpeakerPositionsOf(RAW)).toEqual([
      { coin: "BTC", size: "0.25", positionValue: "15000", leverage: 5 },
      { coin: "ETH", size: "-1.5", positionValue: "2000", leverage: 3 },
    ]);
    expect(groupSpeakerPositionsOf({ clearinghouseState: RAW })).toHaveLength(2);
    expect(groupSpeakerPositionsOf(null)).toEqual([]);
    expect(groupSpeakerPositionsOf({ assetPositions: "nope" })).toEqual([]);
  });
});

describe("群发言者持仓读器（60 秒缓存 / 并发上限）", () => {
  it("同地址 60 秒内只读一次；过期后再读", async () => {
    let now = 1_000;
    const info: GroupSpeakerInfoPort = {
      clearinghouseState: vi.fn(async () => RAW),
    };
    const reader = createGroupSpeakerPositionReader(info, { now: () => now, ttlMs: 60_000 });
    await reader.read("0xAbC");
    await reader.read("0xabc");
    expect(info.clearinghouseState).toHaveBeenCalledTimes(1);
    expect(info.clearinghouseState).toHaveBeenCalledWith({ user: "0xabc" });
    now += 60_000;
    await reader.read("0xABC");
    expect(info.clearinghouseState).toHaveBeenCalledTimes(2);
  });

  it("在途请求去重；失败不缓存（下次再试）", async () => {
    let attempts = 0;
    const info: GroupSpeakerInfoPort = {
      clearinghouseState: vi.fn(async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("boom");
        return RAW;
      }),
    };
    const reader = createGroupSpeakerPositionReader(info);
    const [first, second] = await Promise.all([reader.read("0x01"), reader.read("0x01")]);
    expect(first).toEqual([]);
    expect(second).toEqual([]);
    expect(info.clearinghouseState).toHaveBeenCalledTimes(1);
    await expect(reader.read("0x01")).resolves.toHaveLength(2);
    expect(info.clearinghouseState).toHaveBeenCalledTimes(2);
  });

  it("同时在途不超过并发上限", async () => {
    const releases: (() => void)[] = [];
    let active = 0;
    let peak = 0;
    const info: GroupSpeakerInfoPort = {
      clearinghouseState: vi.fn(
        () =>
          new Promise((resolve) => {
            active += 1;
            peak = Math.max(peak, active);
            releases.push(() => {
              active -= 1;
              resolve(RAW);
            });
          }),
      ),
    };
    const reader = createGroupSpeakerPositionReader(info, { concurrency: 2 });
    const reads = [0, 1, 2, 3, 4].map((index) => reader.read(address(index)));
    await Promise.resolve();
    expect(info.clearinghouseState).toHaveBeenCalledTimes(2);
    releases.shift()?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(info.clearinghouseState).toHaveBeenCalledTimes(3);
    for (;;) {
      const release = releases.shift();
      if (release === undefined) break;
      release();
      await Promise.resolve();
    }
    await Promise.all(reads);
    expect(peak).toBe(2);
  });
});
