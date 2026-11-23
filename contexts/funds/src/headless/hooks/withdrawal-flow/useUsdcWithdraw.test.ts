import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import type { CctpFundingRoute, LegacyFundingRoute } from "../../../domain/FundingRoute";
import {
  composeUsdcWithdraw,
  type UsdcWithdrawSources,
  type WithdrawableAccount,
} from "./useUsdcWithdraw";

const CCTP = {
  id: "cctp",
  balance: { decimals: 6 },
  withdraw: { feeSource: { decimals: 6 } },
} as CctpFundingRoute;
const LEGACY = {
  id: "legacy-bridge",
  balance: { decimals: 6 },
  withdraw: { feeUsdc: "1" },
} as LegacyFundingRoute;
const DESTINATION = asAddress("0x1111111111111111111111111111111111111111");

/** 分离账户 perp 3 + spot 4.1234567；unified 只认 spot。 */
const ACCOUNT: WithdrawableAccount = {
  withdrawable: new BigNumber("3"),
  maxWithdrawableForMode: (isUnified) =>
    isUnified ? new BigNumber("4.1234567") : new BigNumber("7.1234567"),
};

function sources(overrides: Partial<UsdcWithdrawSources> = {}): UsdcWithdrawSources {
  return {
    fee: { data: new BigNumber("0.2"), isPending: false, error: null },
    withdraw: {
      mutate: vi.fn(),
      reset: vi.fn(),
      isPending: false,
      error: null,
      variables: undefined,
    },
    walletReady: true,
    progress: { phase: "withdraw", step: 1, total: 1 },
    clearProgress: vi.fn(),
    ...overrides,
  };
}

describe("composeUsdcWithdraw", () => {
  it("可提上限按账户模式取并向下量化到 withdraw3 精度", () => {
    const separate = composeUsdcWithdraw(
      { route: LEGACY, account: ACCOUNT, isUnified: false },
      sources(),
    );
    expect(separate.maxUsdc?.toFixed()).toBe("7.123456");
    const unified = composeUsdcWithdraw(
      { route: LEGACY, account: ACCOUNT, isUnified: true },
      sources(),
    );
    expect(unified.maxUsdc?.toFixed()).toBe("4.123456");
  });

  it("账户摘要或模式未解析：上限 null（不铺 max=0 的死表单），提交不发", () => {
    const s = sources();
    const noMode = composeUsdcWithdraw({ route: LEGACY, account: ACCOUNT, isUnified: null }, s);
    const noSummary = composeUsdcWithdraw(
      { route: LEGACY, account: undefined, isUnified: false },
      s,
    );
    expect(noMode.maxUsdc).toBeNull();
    expect(noSummary.maxUsdc).toBeNull();
    noMode.submit("5", DESTINATION);
    noSummary.submit("5", DESTINATION);
    expect(s.withdraw.mutate).not.toHaveBeenCalled();
  });

  it("提交带 mutate 时刻的资金口径快照（perp withdrawable + 已量化 mode-aware 上限）", () => {
    const s = sources();
    composeUsdcWithdraw({ route: LEGACY, account: ACCOUNT, isUnified: false }, s).submit(
      "5",
      DESTINATION,
    );
    expect(s.withdraw.mutate).toHaveBeenCalledWith({
      amountUsdc: "5",
      destination: DESTINATION,
      balances: {
        perpWithdrawable: ACCOUNT.withdrawable,
        maxWithdrawableUsdc: new BigNumber("7.123456"),
      },
      isUnified: false,
    });
  });

  it("签名者未就绪 / 已在途：不入队第二笔", () => {
    const noWallet = sources({ walletReady: false });
    composeUsdcWithdraw({ route: LEGACY, account: ACCOUNT, isUnified: false }, noWallet).submit(
      "5",
      DESTINATION,
    );
    expect(noWallet.withdraw.mutate).not.toHaveBeenCalled();

    const pending = sources();
    const inFlight = { ...pending, withdraw: { ...pending.withdraw, isPending: true } };
    composeUsdcWithdraw({ route: LEGACY, account: ACCOUNT, isUnified: false }, inFlight).submit(
      "5",
      DESTINATION,
    );
    expect(pending.withdraw.mutate).not.toHaveBeenCalled();
  });

  it("CCTP 报价：未到则 quote null 且在途；到了按报价给最低额", () => {
    const resolving = composeUsdcWithdraw(
      { route: CCTP, account: ACCOUNT, isUnified: false },
      sources({ fee: { data: undefined, isPending: true, error: null } }),
    );
    expect(resolving.quote).toBeNull();
    expect(resolving.isQuoteResolving).toBe(true);

    const ready = composeUsdcWithdraw(
      { route: CCTP, account: ACCOUNT, isUnified: false },
      sources(),
    );
    expect(ready.quote?.minimum.toFixed()).toBe("0.4");
    expect(ready.isQuoteResolving).toBe(false);
  });

  it("进度只在在途时给出；reset 进行中不摘 mutation 观察者，但总清进度", () => {
    const idle = sources();
    const idleSession = composeUsdcWithdraw(
      { route: LEGACY, account: ACCOUNT, isUnified: false },
      idle,
    );
    expect(idleSession.progress).toBeNull();
    idleSession.reset();
    expect(idle.withdraw.reset).toHaveBeenCalledTimes(1);
    expect(idle.clearProgress).toHaveBeenCalledTimes(1);

    const base = sources();
    const inFlight = { ...base, withdraw: { ...base.withdraw, isPending: true } };
    const pendingSession = composeUsdcWithdraw(
      { route: LEGACY, account: ACCOUNT, isUnified: false },
      inFlight,
    );
    expect(pendingSession.progress).toEqual({ phase: "withdraw", step: 1, total: 1 });
    pendingSession.reset();
    expect(base.withdraw.reset).not.toHaveBeenCalled();
    expect(base.clearProgress).toHaveBeenCalledTimes(1);
  });
});
