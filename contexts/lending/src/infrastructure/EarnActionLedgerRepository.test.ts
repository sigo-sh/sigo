import { describe, expect, it, vi } from "vitest";

import type { Address, HyperliquidRealtime } from "@sigla/shared-kernel";

import {
  decodeEarnActions,
  earnActionLedgerChannel,
  EarnActionLedgerRepository,
} from "./EarnActionLedgerRepository";

const ADDRESS = "0x7fea6971eb1663623690edbb779a05dd9440d824" as Address;

// testnet 实测行（spike 账户，2026-10-05 取证）。
const SUPPLY = {
  time: 1791186553064,
  hash: "0x512289c2a23846d8529c042af21ffc010700a1a83d3b65aaf4eb3515613c20c2",
  delta: {
    type: "borrowLend",
    token: "HYPE",
    operation: "supply",
    amount: "1.0",
    interestAmount: "0.0",
  },
};
const REPAY = {
  time: 1791186750285,
  hash: "0x05861bc82886918306ff042af22c1c01140033adc389b055a94ec71ae78a6b6d",
  delta: {
    type: "borrowLend",
    token: "USDC",
    operation: "repay",
    amount: "7.00000269",
    interestAmount: "0.00000215",
  },
};
const DEPOSIT = { time: 1, hash: "0xaa", delta: { type: "deposit", usdc: "10" } };

const realtime = {} as unknown as HyperliquidRealtime;

describe("decodeEarnActions", () => {
  it("只保留 borrowLend 变体，跳过其他与非法条目", () => {
    const actions = decodeEarnActions([
      DEPOSIT,
      SUPPLY,
      { ...REPAY, delta: { ...REPAY.delta, operation: "liquidate" } },
      { ...REPAY, delta: { ...REPAY.delta, amount: "oops" } },
      REPAY,
    ]);

    expect(actions.map((action) => action.operation)).toEqual(["supply", "repay"]);
    expect(actions[1]?.amount.toFixed()).toBe("7.00000269");
    expect(actions[1]?.interestAmount.toFixed()).toBe("0.00000215");
  });
});

describe("earnActionLedgerChannel", () => {
  it("与 funds 账本订阅同 key（共用底层订阅）", () => {
    expect(earnActionLedgerChannel.key(ADDRESS)).toBe(
      `userNonFundingLedgerUpdates:${ADDRESS.toLowerCase()}`,
    );
  });

  it("解码 WS 帧并按 user 过滤", () => {
    const frame = { user: ADDRESS, nonFundingLedgerUpdates: [DEPOSIT, SUPPLY], isSnapshot: true };
    expect(earnActionLedgerChannel.decode(frame, ADDRESS)?.map((a) => a.token)).toEqual(["HYPE"]);
    expect(
      earnActionLedgerChannel.decode(
        { ...frame, user: "0x0000000000000000000000000000000000000001" },
        ADDRESS,
      ),
    ).toBeUndefined();
    expect(earnActionLedgerChannel.decode({ channel: "x" }, ADDRESS)).toBeUndefined();
  });
});

describe("EarnActionLedgerRepository.read", () => {
  it("自 startTime 0 读全量", async () => {
    const userNonFundingLedgerUpdates = vi.fn(() => Promise.resolve([DEPOSIT, SUPPLY, REPAY]));
    const repository = new EarnActionLedgerRepository(realtime, { userNonFundingLedgerUpdates });

    const actions = await repository.read(ADDRESS);

    expect(userNonFundingLedgerUpdates).toHaveBeenCalledWith({ user: ADDRESS, startTime: 0 });
    expect(actions).toHaveLength(2);
  });

  it("满页以末行 time 续页，并去掉含边界的重叠行", async () => {
    const fullPage: unknown[] = Array.from({ length: 499 }, (_, index) => ({
      ...DEPOSIT,
      time: index + 1,
    }));
    fullPage.push(SUPPLY);
    const userNonFundingLedgerUpdates = vi
      .fn<(params: { user: Address; startTime?: number }) => Promise<unknown>>()
      .mockResolvedValueOnce(fullPage)
      .mockResolvedValueOnce([SUPPLY, REPAY]);
    const repository = new EarnActionLedgerRepository(realtime, { userNonFundingLedgerUpdates });

    const actions = await repository.read(ADDRESS);

    expect(userNonFundingLedgerUpdates).toHaveBeenLastCalledWith({
      user: ADDRESS,
      startTime: SUPPLY.time,
    });
    expect(actions.map((action) => action.operation)).toEqual(["supply", "repay"]);
  });

  it("非数组响应进入 query error，不冒充空历史", async () => {
    const repository = new EarnActionLedgerRepository(realtime, {
      userNonFundingLedgerUpdates: () => Promise.resolve({ error: "x" }),
    });

    await expect(repository.read(ADDRESS)).rejects.toThrow("unexpected ledger response");
  });
});
