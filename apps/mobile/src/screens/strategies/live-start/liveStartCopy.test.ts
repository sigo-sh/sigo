import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import { liveStartFailure, liveStartProblem } from "./liveStartCopy";

// SIG-220 / SIG-221：开实盘检查与启动失败时，归档落后说「行情落后」、HL 账户读额度用完说「忙」并给秒数，不落通用文案。

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

const info = (code: string, extra: { retryAfterSeconds?: number; archiveStale?: boolean }) => ({
  code,
  issues: [],
  definitionIssues: [],
  failure: null,
  retryAfterSeconds: extra.retryAfterSeconds ?? null,
  archiveStale: extra.archiveStale ?? false,
});

describe("开实盘检查的清单外原因", () => {
  it("归档落后：说行情落后；真没行情照旧", () => {
    expect(
      liveStartProblem(i18n, { code: "no_market_data", message: "", archiveStale: true }),
    ).toBe("Market data is behind. Try again in a moment.");
    expect(liveStartProblem(i18n, { code: "no_market_data", message: "" })).toBe(
      "There’s no market data for this coin yet.",
    );
  });

  it("账户读额度用完：说 HL 忙并给秒数；别的读失败照旧", () => {
    expect(
      liveStartProblem(i18n, { code: "account_unavailable", message: "", retryAfter: 30 }),
    ).toBe("Hyperliquid is busy. Try again in 30s.");
    expect(liveStartProblem(i18n, { code: "account_unavailable", message: "" })).toBe(
      "Couldn’t read your Hyperliquid account. Try again in a moment.",
    );
  });
});

describe("开实盘没开成的一行原因", () => {
  it("503 ACCOUNT_READ_BUSY：说忙、没交易、给秒数", () => {
    expect(liveStartFailure(i18n, info("ACCOUNT_READ_BUSY", { retryAfterSeconds: 12 }))).toBe(
      "Hyperliquid is busy. Nothing was traded. Try again in 12s.",
    );
    expect(liveStartFailure(i18n, info("ACCOUNT_READ_BUSY", {}))).toBe(
      "Hyperliquid is busy. Nothing was traded. Try again in a moment.",
    );
  });

  it("no_market_data：归档落后说落后，否则照旧", () => {
    expect(liveStartFailure(i18n, info("no_market_data", { archiveStale: true }))).toBe(
      "Market data is behind. Nothing was traded. Try again in a moment.",
    );
    expect(liveStartFailure(i18n, info("no_market_data", {}))).toBe(
      "This market can’t be traded with this setup. Nothing was traded.",
    );
  });
});
