import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import type { ReadyAccountModeSummary } from "../domain/AccountModeSummary";
import type { PortfolioHistorySnapshot } from "../domain/PortfolioHistory";
import { buildPortfolioOverview } from "../domain/PortfolioOverview";
import {
  resolveAccountSummaryRead,
  type AccountSummaryBalances,
  type AccountSummaryReadInput,
} from "./accountSummaryRead";

const USER = "0xabc" as Address;

// portfolioValueUsdc 是 Trading Equity 在 unified 模式下的分量（见
// `tradingEquityFromAccountModeSummary`）——本文件的合成基线：Trading 70 + Vault 20 + Earn 10
// = Total Equity 100，与 Home 屏 `buildPortfolioOverview` 同一份判据算出的数应逐位相等。
const MODE_SUMMARY: ReadyAccountModeSummary = {
  kind: "unified",
  portfolioValueUsdc: new BigNumber("70"),
  unifiedAccountRatio: new BigNumber("0.1"),
  unifiedAccountRiskLevel: "normal",
  unrealizedPnlUsdc: new BigNumber("1"),
  perpsMaintenanceMarginUsdc: new BigNumber("2"),
  unifiedAccountLeverage: new BigNumber("0.5"),
};

// 模拟真实投影在 `modeInputsIsError` 时的行为：依赖估值/风险输入的字段整片置 undefined
// （`accountModeSummaryProjection.ts`），故 Trading Equity 分量也随之未知。
const MODE_SUMMARY_INPUTS_UNKNOWN: ReadyAccountModeSummary = {
  ...MODE_SUMMARY,
  portfolioValueUsdc: undefined,
};

const AVAILABLE_MARGIN = new BigNumber("80");
const MARGIN_IN_USE = new BigNumber("20");
const VAULT_EQUITIES = [{ equityUsd: "20" }];
const EARN_BALANCE = new BigNumber("10");
// 基线 staking 账户为空（真实零）；含 staking 的口径在下面单独的 describe 里覆盖。
const NO_STAKING = { delegatedHype: "0.0", undelegatedHype: "0.0", pendingWithdrawalHype: "0.0" };
const HYPE_MARK = new BigNumber("40");

const BALANCES: AccountSummaryBalances = {
  totalEquityUsdc: new BigNumber("100"),
  availableMarginUsdc: AVAILABLE_MARGIN,
  marginInUseUsdc: MARGIN_IN_USE,
};

const HISTORY: ReadonlyArray<PortfolioHistorySnapshot> = [];

function input(overrides: Partial<AccountSummaryReadInput> = {}): AccountSummaryReadInput {
  return {
    identity: USER,
    mode: "unifiedAccount",
    modeSummary: MODE_SUMMARY,
    modeIsError: false,
    modeInputsIsError: false,
    availableMarginUsdc: AVAILABLE_MARGIN,
    marginInUseUsdc: MARGIN_IN_USE,
    marginIsError: false,
    vaultEquities: VAULT_EQUITIES,
    vaultEquitiesIsError: false,
    earnBalanceUsdc: EARN_BALANCE,
    earnBalanceIsError: false,
    stakingHoldings: NO_STAKING,
    stakingIsError: false,
    hypeMarkUsdc: HYPE_MARK,
    history: HISTORY,
    historyIsError: false,
    recovery: { retry: vi.fn(), isRetrying: false },
    ...overrides,
  };
}

describe("resolveAccountSummaryRead", () => {
  it("无 read identity 是非瞬时 unavailable，不给 Retry", () => {
    const read = resolveAccountSummaryRead(input({ identity: undefined }));
    expect(read.kind).toBe("unavailable");
    expect(read).not.toHaveProperty("retry");
  });

  it("模式摘要仍在读时整块 loading，不发布任何快照", () => {
    const read = resolveAccountSummaryRead(
      input({ modeSummary: { kind: "loading" }, mode: undefined }),
    );
    expect(read).toEqual({ kind: "loading" });
  });

  it("必需的下单额度切片仍在路上时也是 loading（不先印一个 `--`）", () => {
    const read = resolveAccountSummaryRead(input({ availableMarginUsdc: undefined }));
    expect(read).toEqual({ kind: "loading" });
  });

  it("无快照 + 读失败 = 可恢复 error，带 Retry", () => {
    const read = resolveAccountSummaryRead(
      input({ modeSummary: { kind: "loading" }, mode: undefined, modeIsError: true }),
    );
    expect(read.kind).toBe("error");
    expect(read).toHaveProperty("retry");
  });

  it("必需切片仍在读、但已有别的读失败时不转圈——失败不得被 loading 掩盖", () => {
    const read = resolveAccountSummaryRead(
      input({ availableMarginUsdc: undefined, marginIsError: true }),
    );
    expect(read.kind).toBe("degraded");
    if (read.kind !== "degraded") throw new Error("unreachable");
    expect(read.retry).toBeTypeOf("function");
    expect(read.snapshot.balances).toEqual({ status: "unavailable" });
  });

  it("无快照 + 非失败的 unavailable 保持 unavailable（不冒充请求错误）", () => {
    const read = resolveAccountSummaryRead(
      input({ modeSummary: { kind: "unavailable" }, mode: undefined }),
    );
    expect(read).toEqual({ kind: "unavailable" });
  });

  it("全部切片就绪 = ready，且不带 Retry", () => {
    const read = resolveAccountSummaryRead(input());
    expect(read.kind).toBe("ready");
    expect(read).not.toHaveProperty("retry");
    if (read.kind !== "ready") throw new Error("unreachable");
    expect(read.snapshot.identity).toBe(USER);
    expect(read.snapshot.mode).toBe("unifiedAccount");
    expect(read.snapshot.balances).toEqual({ status: "ready", value: BALANCES });
    expect(read.snapshot.history).toEqual({ status: "ready", value: HISTORY });
  });

  it("真实零余额走 ready 并保留合法零值", () => {
    const read = resolveAccountSummaryRead(
      input({
        modeSummary: { ...MODE_SUMMARY, portfolioValueUsdc: new BigNumber(0) },
        availableMarginUsdc: new BigNumber(0),
        marginInUseUsdc: new BigNumber(0),
        vaultEquities: [],
        earnBalanceUsdc: new BigNumber(0),
      }),
    );
    expect(read.kind).toBe("ready");
    if (read.kind !== "ready") throw new Error("unreachable");
    expect(read.snapshot.balances).toEqual({
      status: "ready",
      value: {
        totalEquityUsdc: new BigNumber(0),
        availableMarginUsdc: new BigNumber(0),
        marginInUseUsdc: new BigNumber(0),
      },
    });
  });

  it("下单额度切片失败 = degraded，只有 balances 一片 unavailable，模式摘要照留", () => {
    const read = resolveAccountSummaryRead(
      input({ availableMarginUsdc: undefined, marginIsError: true }),
    );
    expect(read.kind).toBe("degraded");
    if (read.kind !== "degraded") throw new Error("unreachable");
    expect(read.unavailableSlices).toEqual(["tradingBalances"]);
    expect(read.isStale).toBe(false);
    expect(read.snapshot.modeSummary).toBe(MODE_SUMMARY);
    expect(read.snapshot.balances).toEqual({ status: "unavailable" });
  });

  describe("Total Equity 三源合成（SIGLA-793：Vault/Earn 未知 ⇒ balances 整片 unavailable）", () => {
    it("Vault 权益读失败 ⇒ balances 整片 unavailable，不吐 trading-only 的部分合计", () => {
      const read = resolveAccountSummaryRead(
        input({ vaultEquities: undefined, vaultEquitiesIsError: true }),
      );
      expect(read.kind).toBe("degraded");
      if (read.kind !== "degraded") throw new Error("unreachable");
      expect(read.unavailableSlices).toEqual(["tradingBalances"]);
      expect(read.snapshot.balances).toEqual({ status: "unavailable" });
    });

    it("Vault 权益数组非有限数（损坏数据）⇒ 同样判 unavailable，不当零合计", () => {
      const read = resolveAccountSummaryRead(input({ vaultEquities: [{ equityUsd: "abc" }] }));
      expect(read.kind).toBe("degraded");
      if (read.kind !== "degraded") throw new Error("unreachable");
      expect(read.snapshot.balances).toEqual({ status: "unavailable" });
    });

    it("Earn Balance 读失败 ⇒ balances 整片 unavailable", () => {
      const read = resolveAccountSummaryRead(
        input({ earnBalanceUsdc: undefined, earnBalanceIsError: true }),
      );
      expect(read.kind).toBe("degraded");
      if (read.kind !== "degraded") throw new Error("unreachable");
      expect(read.unavailableSlices).toEqual(["tradingBalances"]);
      expect(read.snapshot.balances).toEqual({ status: "unavailable" });
    });

    it("Vault/Earn 未知时，history 与 accountModeSummary 两片仍按各自状态正常呈现", () => {
      const read = resolveAccountSummaryRead(
        input({ vaultEquities: undefined, vaultEquitiesIsError: true }),
      );
      expect(read.kind).toBe("degraded");
      if (read.kind !== "degraded") throw new Error("unreachable");
      expect(read.snapshot.history).toEqual({ status: "ready", value: HISTORY });
      expect(read.snapshot.modeSummary).toBe(MODE_SUMMARY);
    });

    it("Vault/Earn 仍在读（无失败）⇒ balances 整片 loading，不提前判 unavailable", () => {
      const read = resolveAccountSummaryRead(input({ vaultEquities: undefined }));
      expect(read).toEqual({ kind: "loading" });
    });

    it("Vault 与 Earn 均就绪时，Total Equity = Trading Equity + Vault 合计 + Earn Balance", () => {
      const read = resolveAccountSummaryRead(
        input({
          vaultEquities: [{ equityUsd: "12.5" }, { equityUsd: "7.5" }],
          earnBalanceUsdc: new BigNumber("5"),
        }),
      );
      expect(read.kind).toBe("ready");
      if (read.kind !== "ready") throw new Error("unreachable");
      if (read.snapshot.balances.status !== "ready") throw new Error("unreachable");
      expect(read.snapshot.balances.value.totalEquityUsdc.toFixed()).toBe("95");
    });

    it("Manual 模式下 Trading Equity = Spot 权益 + Perps 权益（与 buildPortfolioOverview 同判据）", () => {
      const manualSummary: ReadyAccountModeSummary = {
        kind: "manual",
        spotEquityUsdc: new BigNumber("30"),
        perpsEquityUsdc: new BigNumber("40"),
        perpsBalanceUsdc: new BigNumber("40"),
        unrealizedPnlUsdc: new BigNumber("0"),
        crossMarginRatio: new BigNumber("0.1"),
        crossMarginRiskLevel: "normal",
        maintenanceMarginUsdc: new BigNumber("2"),
        crossAccountLeverage: new BigNumber("0.5"),
      };
      const read = resolveAccountSummaryRead(
        input({ mode: "disabled", modeSummary: manualSummary }),
      );
      expect(read.kind).toBe("ready");
      if (read.kind !== "ready") throw new Error("unreachable");
      if (read.snapshot.balances.status !== "ready") throw new Error("unreachable");
      // Trading Equity = 30 + 40 = 70，加 Vault 20 + Earn 10 = 100（与 unified 基线同构对照）。
      expect(read.snapshot.balances.value.totalEquityUsdc.toFixed()).toBe("100");
    });
  });

  describe("Staking 计入 Total Equity（SIGLA-789 / ADR-0170）", () => {
    it("委托中 + 未委托 + 待提取 HYPE × HYPE mark 计入 Total Equity", () => {
      const read = resolveAccountSummaryRead(
        input({
          stakingHoldings: {
            delegatedHype: "0.1",
            undelegatedHype: "0.05",
            pendingWithdrawalHype: "0.1",
          },
        }),
      );
      expect(read.kind).toBe("ready");
      if (read.kind !== "ready") throw new Error("unreachable");
      if (read.snapshot.balances.status !== "ready") throw new Error("unreachable");
      // 100 + 0.25 × 40
      expect(read.snapshot.balances.value.totalEquityUsdc.toFixed()).toBe("110");
    });

    it("staking 来源失败 ⇒ balances 整片 unavailable，大数 Unavailable 而不是少算", () => {
      const read = resolveAccountSummaryRead(
        input({ stakingHoldings: undefined, stakingIsError: true }),
      );
      expect(read.kind).toBe("degraded");
      if (read.kind !== "degraded") throw new Error("unreachable");
      expect(read.unavailableSlices).toEqual(["tradingBalances"]);
      expect(read.snapshot.balances).toEqual({ status: "unavailable" });
    });

    it("staking 刷新失败但有上一份值 ⇒ 保留快照并标 stale", () => {
      const read = resolveAccountSummaryRead(input({ stakingIsError: true }));
      expect(read.kind).toBe("degraded");
      if (read.kind !== "degraded") throw new Error("unreachable");
      expect(read.isStale).toBe(true);
      expect(read.snapshot.balances).toEqual({ status: "ready", value: BALANCES });
    });

    it("staking 仍在读 ⇒ 整块 loading，不先吐不含 staking 的合计", () => {
      const read = resolveAccountSummaryRead(input({ stakingHoldings: undefined }));
      expect(read).toEqual({ kind: "loading" });
    });

    it("持有 staking HYPE 但 HYPE 价未到帧 ⇒ loading，不按零计", () => {
      const read = resolveAccountSummaryRead(
        input({
          stakingHoldings: { ...NO_STAKING, delegatedHype: "0.1" },
          hypeMarkUsdc: undefined,
        }),
      );
      expect(read).toEqual({ kind: "loading" });
    });
  });

  it("历史切片失败不抹掉当前权益，也不冒充空历史", () => {
    const read = resolveAccountSummaryRead(input({ history: undefined, historyIsError: true }));
    expect(read.kind).toBe("degraded");
    if (read.kind !== "degraded") throw new Error("unreachable");
    expect(read.unavailableSlices).toEqual(["accountHistory"]);
    expect(read.snapshot.balances).toEqual({ status: "ready", value: BALANCES });
    expect(read.snapshot.history).toEqual({ status: "unavailable" });
  });

  it("历史仍在读不算降级：其余切片照常 ready，历史自己是 loading", () => {
    const read = resolveAccountSummaryRead(input({ history: undefined }));
    expect(read.kind).toBe("ready");
    if (read.kind !== "ready") throw new Error("unreachable");
    expect(read.snapshot.history).toEqual({ status: "loading" });
  });

  it("后台刷新失败保留整份快照并标 stale，同时给 Retry", () => {
    const read = resolveAccountSummaryRead(input({ marginIsError: true, historyIsError: true }));
    expect(read.kind).toBe("degraded");
    if (read.kind !== "degraded") throw new Error("unreachable");
    expect(read.isStale).toBe(true);
    expect(read.unavailableSlices).toEqual([]);
    expect(read.snapshot.balances).toEqual({ status: "ready", value: BALANCES });
    expect(read.retry).toBeTypeOf("function");
  });

  it("账户模式读失败但快照仍在 = stale（React Query 留着上一份 mode）", () => {
    const read = resolveAccountSummaryRead(input({ modeIsError: true }));
    expect(read.kind).toBe("degraded");
    if (read.kind !== "degraded") throw new Error("unreachable");
    expect(read.isStale).toBe(true);
    expect(read.unavailableSlices).toEqual([]);
  });

  it("估值 / 风险输入失败 ⇒ Trading Equity 分量随之未知，balances 与 accountModeSummary 两片都判 unavailable（不是 stale）", () => {
    const read = resolveAccountSummaryRead(
      input({ modeSummary: MODE_SUMMARY_INPUTS_UNKNOWN, modeInputsIsError: true }),
    );
    expect(read.kind).toBe("degraded");
    if (read.kind !== "degraded") throw new Error("unreachable");
    // 说「显示上一次成功加载的数值」会是假话：那几行现在印的是 `--`，不是旧值。
    expect(read.isStale).toBe(false);
    expect(read.unavailableSlices).toEqual(["tradingBalances", "accountModeSummary"]);
    expect(read.snapshot.balances).toEqual({ status: "unavailable" });
  });

  describe("Portfolio Margin：Earn 不是应计切片（SIGLA-1159）", () => {
    const PM = { mode: "portfolioMargin" } as const;

    it("Total Equity 不加 Earn，且与 buildPortfolioOverview 对同一 PM 输入逐位相等", () => {
      const read = resolveAccountSummaryRead(input(PM));
      if (read.kind !== "ready") throw new Error("unreachable");
      if (read.snapshot.balances.status !== "ready") throw new Error("unreachable");

      // trading 70 + vault 20 + staking 0；Unified 同输入为 100（含 Earn 10）。
      expect(read.snapshot.balances.value.totalEquityUsdc.toFixed()).toBe("90");

      const overview = buildPortfolioOverview({
        accountMode: "portfolioMargin",
        spotBalances: [{ coin: "USDC", total: "70", markPx: "1" }],
        vaultEquities: VAULT_EQUITIES,
        earnBalanceUsdc: EARN_BALANCE.toFixed(),
        stakingHoldings: NO_STAKING,
      });
      expect(overview.totalEquityUsdc).toBe(read.snapshot.balances.value.totalEquityUsdc.toFixed());
    });

    it("Earn 未传 ⇒ balances 仍 ready", () => {
      const read = resolveAccountSummaryRead(input({ ...PM, earnBalanceUsdc: undefined }));
      expect(read.kind).toBe("ready");
      if (read.kind !== "ready") throw new Error("unreachable");
      expect(read.snapshot.balances.status).toBe("ready");
    });

    it("Earn 读失败 ⇒ balances 仍 ready，不降级", () => {
      const read = resolveAccountSummaryRead(
        input({ ...PM, earnBalanceUsdc: undefined, earnBalanceIsError: true }),
      );
      expect(read.kind).toBe("ready");
      if (read.kind !== "ready") throw new Error("unreachable");
      expect(read.snapshot.balances.status).toBe("ready");
    });
  });

  it("快照原样携带入参的钱包与模式（身份守卫本身在 hook 层，另有用例）", () => {
    const other = "0xdef" as Address;
    const read = resolveAccountSummaryRead(input({ identity: other, mode: "portfolioMargin" }));
    if (read.kind !== "ready") throw new Error("unreachable");
    expect(read.snapshot.identity).toBe(other);
    expect(read.snapshot.mode).toBe("portfolioMargin");
  });
});
