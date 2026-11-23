import { describe, expect, test } from "vitest";

import type { TwapHistoryEntry } from "../../../domain/entities/AccountDto";
import { mergeTwapHistory } from "./useTwapStream";

const STATE = {
  coin: "ETH",
  side: "buy" as const,
  sz: "1",
  executedSz: "0",
  executedNtl: "0",
  minutes: 60,
  randomize: false,
  reduceOnly: false,
  timestamp: 1_700_000_000_000,
};

const entry = (
  twapId: number,
  status: TwapHistoryEntry["status"],
  time: number,
): TwapHistoryEntry => ({
  time,
  state: STATE,
  status,
  twapId,
});

describe("mergeTwapHistory", () => {
  test("snapshot：整体替换", () => {
    const prev = [entry(1, "activated", 100)];
    const incoming = [entry(2, "finished", 200)];
    expect(mergeTwapHistory(prev, incoming, true)).toEqual(incoming);
  });

  test("无 prev：直接取 incoming", () => {
    const incoming = [entry(1, "activated", 100)];
    expect(mergeTwapHistory(undefined, incoming, false)).toEqual(incoming);
  });

  test("增量：新条目在前 + 按 twapId-status-time 去重", () => {
    const prev = [entry(1, "activated", 100)];
    // 同 twapId 但状态翻转 = 新行；重复 activated = 去重
    const incoming = [entry(1, "terminated", 150), entry(1, "activated", 100)];
    const merged = mergeTwapHistory(prev, incoming, false);
    expect(merged).toHaveLength(2);
    expect(merged[0]?.status).toBe("terminated"); // 新在前
    expect(merged[1]?.status).toBe("activated");
  });
});
