import { describe, expect, it } from "vitest";

import { formatDateTime } from "@sigla/shared-kernel";

import { EarnAction } from "../../domain/EarnAction";
import { EarnInterestRecord } from "../../domain/EarnInterest";
import { projectEarnActionRows } from "../history/earnActionRows";
import { projectEarnInterestRows } from "../interest/earnInterestRows";
import { buildEarnActionHistoryCsv, buildEarnInterestCsv } from "./earnCsv";

describe("buildEarnInterestCsv", () => {
  it("列 time,token,paid,earned；token 走官方显示名（SIGLA-1380，查不到时退回 L1 名）；paid 为原始 borrow（不取负）", () => {
    const time = Date.UTC(2026, 9, 5, 3, 0, 0);
    const records = [
      new EarnInterestRecord({ time, token: "TZERO", borrow: "0.00000634", supply: "0.0" }),
      new EarnInterestRecord({ time: time + 1, token: "UNKNOWN", borrow: "0", supply: "1" }),
    ];
    const rows = projectEarnInterestRows(records, [
      { index: 0, name: "TZERO", displayName: "USDT", szDecimals: 6, weiDecimals: 8 },
    ]);
    const csv = buildEarnInterestCsv(rows, "en-US");

    const [header, tzero, unknown] = csv.split("\n");
    expect(header).toBe("time,token,paid,earned");
    expect(tzero).toBe(`"${formatDateTime(time, "en-US")}",USDT,0.00000634,0`);
    // 查不到显示名的 token 退回 L1 原名（同表格 `asset` 字段的退回规则）。
    expect(unknown).toBe(`"${formatDateTime(time + 1, "en-US")}",UNKNOWN,0,1`);
  });

  it("按时间升序输出，不依赖上游传入顺序（官方升序，SIGLA-1380）", () => {
    const records = [
      new EarnInterestRecord({ time: 2_000, token: "HYPE", borrow: "0", supply: "1" }),
      new EarnInterestRecord({ time: 1_000, token: "USDC", borrow: "0", supply: "2" }),
    ];
    const csv = buildEarnInterestCsv(projectEarnInterestRows(records, []), "en-US");

    const [, first, second] = csv.split("\n");
    expect(first).toContain("USDC");
    expect(second).toContain("HYPE");
  });
});

describe("buildEarnActionHistoryCsv", () => {
  it("列去掉 status；位置为原始值；按时间升序；fee 恒 0 USDC", () => {
    const repay = new EarnAction({
      time: Date.UTC(2026, 9, 5, 4),
      hash: "0xb",
      token: "USDC",
      operation: "repay",
      amount: "7.00000269",
      interestAmount: "0.00000215",
    });
    const supply = new EarnAction({
      time: Date.UTC(2026, 9, 5, 3),
      hash: "0xa",
      token: "HYPE",
      operation: "supply",
      amount: "1.0",
      interestAmount: "0.0",
    });
    const csv = buildEarnActionHistoryCsv(
      projectEarnActionRows([repay, supply], "disabled", []),
      "en-US",
    );

    const [header, first, second] = csv.split("\n");
    expect(header).toBe("time,action,source,destination,accountValueChange,fee");
    expect(first).toBe(`"${formatDateTime(supply.time, "en-US")}",supply,spot,earn,-1 HYPE,0 USDC`);
    expect(second).toBe(
      `"${formatDateTime(repay.time, "en-US")}",repay,spot,earn,-7.00000269 USDC,0 USDC`,
    );
  });

  it("accountValueChange 的 token 走官方显示名（SIGLA-1380，查不到时退回 L1 名）", () => {
    const supply = new EarnAction({
      time: 1_000,
      hash: "0xa",
      token: "TZERO",
      operation: "supply",
      amount: "1.0",
      interestAmount: "0.0",
    });
    const csv = buildEarnActionHistoryCsv(
      projectEarnActionRows([supply], "disabled", [{ name: "TZERO", displayName: "USDT" }]),
      "en-US",
    );

    const [, row] = csv.split("\n");
    expect(row).toBe(`"${formatDateTime(supply.time, "en-US")}",supply,spot,earn,-1 USDT,0 USDC`);
  });
});
