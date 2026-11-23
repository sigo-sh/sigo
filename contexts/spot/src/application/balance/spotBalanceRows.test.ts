import { describe, expect, it } from "vitest";

import { SpotBalance } from "../../domain/entities/SpotBalance";
import { projectSpotBalanceRows } from "./spotBalanceRows";

function balance(coin: string, token: number, total: string): SpotBalance {
  return new SpotBalance({ coin, token, total, hold: "0", entryNtl: "0" });
}

const MARK_PX: Record<string, string | null> = {
  HYPE: "42.5",
  USDC: "1",
  PURR: null,
};

function markPxFor(b: SpotBalance): string | null {
  return MARK_PX[b.coin] ?? null;
}

describe("projectSpotBalanceRows", () => {
  it("按 markPx 估值：USDC Value = total × markPx，全程 BigNumber", () => {
    const rows = projectSpotBalanceRows({
      balances: [balance("HYPE", 150, "2.5")],
      markPxFor,
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]?.usdcValue?.toFixed(2)).toBe("106.25");
  });

  it("markPx 缺席（无 BASE/USDC 市场 / ctx 未到）→ usdcValue 为 null，不臆造 0", () => {
    const rows = projectSpotBalanceRows({ balances: [balance("PURR", 1, "10")], markPxFor });

    expect(rows[0]?.usdcValue).toBeNull();
  });

  it("按 USDC Value 降序；无估值的行永远排在最后并按 coin 稳定排序", () => {
    const rows = projectSpotBalanceRows({
      balances: [
        balance("PURR", 1, "10"),
        balance("USDC", 0, "100"),
        balance("HYPE", 150, "2.5"),
        balance("ZZZ", 9, "1"),
      ],
      markPxFor,
    });

    expect(rows.map((row) => row.balance.coin)).toEqual(["HYPE", "USDC", "PURR", "ZZZ"]);
  });

  it("零余额行不进列表（HL 会保留清空后的 token 行）", () => {
    const rows = projectSpotBalanceRows({
      balances: [balance("HYPE", 150, "0"), balance("USDC", 0, "5")],
      markPxFor,
    });

    expect(rows.map((row) => row.balance.coin)).toEqual(["USDC"]);
  });

  it("不改写入参数组（投影是纯函数）", () => {
    const balances = [balance("USDC", 0, "1"), balance("HYPE", 150, "2")];

    projectSpotBalanceRows({ balances, markPxFor });

    expect(balances.map((b) => b.coin)).toEqual(["USDC", "HYPE"]);
  });
});
