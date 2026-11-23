import { describe, expect, it } from "vitest";

import { matchesCommandQuery } from "./commandMatch";

describe("matchesCommandQuery", () => {
  it("空查询 / 纯空白全收", () => {
    expect(matchesCommandQuery("", "Markets")).toBe(true);
    expect(matchesCommandQuery("   ", "Markets")).toBe(true);
  });
  it("忽略大小写，任一文本命中即可", () => {
    expect(matchesCommandQuery("DEP", "Deposit")).toBe(true);
    expect(matchesCommandQuery("acc", "Referrals", "Account")).toBe(true);
  });
  it("无命中", () => {
    expect(matchesCommandQuery("zzz", "Deposit", "Account")).toBe(false);
  });
});
