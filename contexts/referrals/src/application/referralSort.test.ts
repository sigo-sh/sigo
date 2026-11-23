import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import type { LegacyRewardRow, ReferralRow } from "../domain/Referral";
import {
  DEFAULT_LEGACY_REWARD_ROW_SORT,
  DEFAULT_REFERRAL_ROW_SORT,
  nextReferralSort,
  sortLegacyRewardRows,
  sortReferralRows,
} from "./referralSort";

function row(partial: Partial<ReferralRow>): ReferralRow {
  return {
    user: "0x1111111111111111111111111111111111111111" as Address,
    timeJoinedMs: 0,
    cumVlm: new BigNumber(0),
    feesPaid: new BigNumber(0),
    yourRewards: new BigNumber(0),
    ...partial,
  };
}

function legacyRow(partial: Partial<LegacyRewardRow>): LegacyRewardRow {
  return {
    timeMs: 0,
    yourVolume: new BigNumber(0),
    yourReferralVolume: new BigNumber(0),
    totalRewardsEarned: new BigNumber(0),
    ...partial,
  };
}

describe("sortReferralRows", () => {
  const rows = [
    row({ user: "0xaaa" as Address, cumVlm: new BigNumber(100) }),
    row({ user: "0xbbb" as Address, cumVlm: new BigNumber(300) }),
    row({ user: "0xccc" as Address, cumVlm: new BigNumber(200) }),
  ];

  it("default sort is cumVlm desc", () => {
    expect(DEFAULT_REFERRAL_ROW_SORT).toEqual({ key: "cumVlm", direction: "desc" });
  });

  it("sorts by cumVlm desc", () => {
    const sorted = sortReferralRows(rows, { key: "cumVlm", direction: "desc" });
    expect(sorted.map((r) => r.user)).toEqual(["0xbbb", "0xccc", "0xaaa"]);
  });

  it("sorts by cumVlm asc", () => {
    const sorted = sortReferralRows(rows, { key: "cumVlm", direction: "asc" });
    expect(sorted.map((r) => r.user)).toEqual(["0xaaa", "0xccc", "0xbbb"]);
  });

  it("does not mutate the input array", () => {
    const copy = [...rows];
    sortReferralRows(rows, { key: "cumVlm", direction: "asc" });
    expect(rows).toEqual(copy);
  });
});

describe("sortLegacyRewardRows", () => {
  it("default sort is time desc", () => {
    expect(DEFAULT_LEGACY_REWARD_ROW_SORT).toEqual({ key: "time", direction: "desc" });
  });

  it("sorts by time desc", () => {
    const rows = [legacyRow({ timeMs: 1 }), legacyRow({ timeMs: 3 }), legacyRow({ timeMs: 2 })];
    expect(
      sortLegacyRewardRows(rows, { key: "time", direction: "desc" }).map((r) => r.timeMs),
    ).toEqual([3, 2, 1]);
  });
});

describe("nextReferralSort", () => {
  it("switches to a new column at its default direction", () => {
    expect(nextReferralSort({ key: "cumVlm", direction: "desc" }, "user", "asc")).toEqual({
      key: "user",
      direction: "asc",
    });
  });

  it("flips direction on the same column", () => {
    expect(nextReferralSort({ key: "cumVlm", direction: "desc" }, "cumVlm")).toEqual({
      key: "cumVlm",
      direction: "asc",
    });
  });
});
