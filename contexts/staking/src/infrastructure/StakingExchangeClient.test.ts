import { describe, expect, it, vi } from "vitest";

import { isAmbiguousUserSignedWrite, type Address } from "@sigla/shared-kernel";

import {
  executeStakingLink,
  executeStakingTransfer,
  executeTokenDelegate,
  type StakingExchange,
} from "./StakingExchangeClient";

const VALIDATOR = "0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" as const;

function makeExchange() {
  const cDeposit = vi.fn(async () => ({ status: "ok" }));
  const cWithdraw = vi.fn(async () => ({ status: "ok" }));
  const tokenDelegate = vi.fn(async () => ({ status: "ok" }));
  const linkStakingUser = vi.fn(async () => ({ status: "ok" }));
  const exchange: StakingExchange = { cDeposit, cWithdraw, tokenDelegate, linkStakingUser };
  return { exchange, cDeposit, cWithdraw, tokenDelegate, linkStakingUser };
}

describe("executeStakingTransfer", () => {
  it("toStaking → cDeposit,human HYPE 换成 1e8 整数", async () => {
    const { exchange, cDeposit, cWithdraw } = makeExchange();
    await executeStakingTransfer(exchange, { hype: "2.66739600", toStaking: true });

    expect(cDeposit).toHaveBeenCalledWith({ wei: 266_739_600 });
    expect(cWithdraw).not.toHaveBeenCalled();
  });

  it("非 toStaking → cWithdraw(进 7 天队列)", async () => {
    const { exchange, cWithdraw } = makeExchange();
    await executeStakingTransfer(exchange, { hype: "1", toStaking: false });

    expect(cWithdraw).toHaveBeenCalledWith({ wei: 100_000_000 });
  });

  it("金额非法时提交前就抛,不发出请求", async () => {
    const { exchange, cDeposit } = makeExchange();
    await expect(
      executeStakingTransfer(exchange, { hype: "0", toStaking: true }),
    ).rejects.toThrow();
    expect(cDeposit).not.toHaveBeenCalled();
  });
});

describe("executeTokenDelegate", () => {
  it("validator 小写提交,isUndelegate 透传", async () => {
    const { exchange, tokenDelegate } = makeExchange();
    await executeTokenDelegate(exchange, {
      validator: VALIDATOR,
      hype: "10",
      isUndelegate: true,
    });

    expect(tokenDelegate).toHaveBeenCalledWith({
      validator: VALIDATOR.toLowerCase(),
      wei: 1_000_000_000,
      isUndelegate: true,
    });
  });

  it("超 8 位的尾数向下截断,绝不进位超出用户可用额", async () => {
    const { exchange, tokenDelegate } = makeExchange();
    await executeTokenDelegate(exchange, {
      validator: VALIDATOR,
      hype: "1.999999999",
      isUndelegate: false,
    });

    expect(tokenDelegate).toHaveBeenCalledWith(expect.objectContaining({ wei: 199_999_999 }));
  });
});

// 载荷形状 = SIGLA-1011 spike testnet 实签请求体的 action 字段(FINDINGS §1):
// `{ type: "linkStakingUser", user: <对端小写>, isFinalize, … }`;signatureChainId / hyperliquidChain /
// nonce 由 SDK 补齐。
describe("executeStakingLink", () => {
  const TRADING = "0x8d18FC5Aa60a36Dc09ED46c2456e9236c670b261" as Address;
  const STAKING = "0x91697f31f6d6eFefF708eE44ff90673F9Ad93788" as Address;

  it("step 1 · trading 方发起:user = staking 地址(小写),isFinalize false", async () => {
    const { exchange, linkStakingUser } = makeExchange();
    await executeStakingLink(exchange, { role: "trading", peer: STAKING });

    expect(linkStakingUser).toHaveBeenCalledExactlyOnceWith({
      user: "0x91697f31f6d6efeff708ee44ff90673f9ad93788",
      isFinalize: false,
    });
  });

  it("step 2 · staking 方确认:user = trading 地址(小写),isFinalize true", async () => {
    const { exchange, linkStakingUser } = makeExchange();
    await executeStakingLink(exchange, { role: "staking", peer: TRADING });

    expect(linkStakingUser).toHaveBeenCalledExactlyOnceWith({
      user: "0x8d18fc5aa60a36dc09ed46c2456e9236c670b261",
      isFinalize: true,
    });
  });

  it("HL 拒单原样上抛(壳负责映射可读原因)", async () => {
    const { exchange, linkStakingUser } = makeExchange();
    linkStakingUser.mockRejectedValueOnce(new Error("Must deposit before performing actions."));
    await expect(executeStakingLink(exchange, { role: "trading", peer: STAKING })).rejects.toThrow(
      "Must deposit before performing actions.",
    );
  });
});

describe("质押写动作落地口径", () => {
  const timeout = new TypeError("fetch failed");

  it("cDeposit / cWithdraw 超时 = ambiguous", async () => {
    const { exchange, cDeposit, cWithdraw } = makeExchange();
    cDeposit.mockRejectedValueOnce(timeout);
    cWithdraw.mockRejectedValueOnce(timeout);
    const deposit = await executeStakingTransfer(exchange, { hype: "1", toStaking: true }).catch(
      (e: unknown) => e,
    );
    const withdraw = await executeStakingTransfer(exchange, { hype: "1", toStaking: false }).catch(
      (e: unknown) => e,
    );
    expect(isAmbiguousUserSignedWrite(deposit)).toBe(true);
    expect(isAmbiguousUserSignedWrite(withdraw)).toBe(true);
  });

  it("tokenDelegate 超时 = ambiguous", async () => {
    const { exchange, tokenDelegate } = makeExchange();
    tokenDelegate.mockRejectedValueOnce(timeout);
    const error = await executeTokenDelegate(exchange, {
      validator: VALIDATOR,
      hype: "1",
      isUndelegate: false,
    }).catch((e: unknown) => e);
    expect(isAmbiguousUserSignedWrite(error)).toBe(true);
  });
});
