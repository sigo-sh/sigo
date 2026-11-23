import { i18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import type { PortfolioInterestActivityRow, PortfolioTransferActivityRow } from "@sigla/portfolio";

// 仅为其 `i18n.load("en", {})` + `i18n.activate("en")` 的模块级副作用（同 `accountHistoryCsv.test.tsx`）：
// CSV builder 直接吃进程内单例 `@lingui/core` 的 `i18n`，source-text-as-id 下空 catalog 回退源文本。
import "@/platform/i18n/renderWithI18n.fixture";

import { portfolioInterestCsv, portfolioTransfersCsv } from "./portfolioLedgerExport";

const INTEREST: PortfolioInterestActivityRow = {
  id: "i1",
  time: "2026-10-01 08:00",
  token: "USDC",
  paid: "--",
  paidTone: "neutral",
  earned: "0.34",
  earnedTone: "up",
  earnedValue: "+0.34",
};

const TRANSFER: PortfolioTransferActivityRow = {
  id: "t1",
  time: "2026-10-01 09:00",
  status: "Completed",
  statusTone: "up",
  action: "deposit",
  actionKind: "deposit",
  source: "arbitrum",
  destination: "trading",
  counterpartyAddress: null,
  valueChange: "+500 USDC",
  valueChangeTone: "up",
  fee: "1.00 USDC",
  hash: `0x${"1".repeat(64)}`,
  hasExplorerLink: true,
  bridgeExplorerTxUrl: null,
  valueChangeValue: "+500",
  valueChangeAsset: "USDC",
  feeValue: "1",
  feeAsset: "USDC",
};

describe("portfolioInterestCsv（列同表头、值同表格显示文本）", () => {
  it("表头 Time/Asset/Paid/Earned，值取自行上已格式化的字段", () => {
    const csv = portfolioInterestCsv([INTEREST], i18n);

    expect(csv.split("\n")).toEqual(["Time,Asset,Paid,Earned", "2026-10-01 08:00,USDC,--,0.34"]);
  });
});

describe("portfolioTransfersCsv（列同表头、值同表格显示文本）", () => {
  it("Action/Source/Destination 按令牌查文案表，其余列取行上已格式化的字段", () => {
    const csv = portfolioTransfersCsv([TRANSFER], i18n);

    expect(csv.split("\n")).toEqual([
      "Time,Status,Action,Source,Destination,Account Value Change,Fee",
      "2026-10-01 09:00,Completed,Deposit,Arbitrum,Trading Account,+500 USDC,1.00 USDC",
    ]);
  });
});
