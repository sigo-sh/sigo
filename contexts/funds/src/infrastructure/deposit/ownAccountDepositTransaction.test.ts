import { encodeFunctionData, erc20Abi, pad, type Hex } from "viem";
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { CCTP_EXTENSION_ABI, encodeForwardHookData } from "./DepositExecutor";
import { isOwnAccountDepositTransaction } from "./ownAccountDepositTransaction";

const MASTER = "0x1111111111111111111111111111111111111111" as Address;
const ATTACKER = "0x9999999999999999999999999999999999999999" as Address;
const USDC = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831" as Address;
const BRIDGE = "0x2Df1c51E09aECF9cacB7bc98cB1742757f163dF7" as Address;
const EXTENSION = "0x00000000000000000000000000000000000000e1" as Address;
const FORWARDER = "0x00000000000000000000000000000000000000f2" as Address;

function network(cctpEnabled = true) {
  return {
    getLegacyUsdcAddress: () => USDC,
    getLegacyBridgeAddress: () => BRIDGE,
    getCctpExtensionAddress: () => EXTENSION,
    getCctpForwarderAddress: () => FORWARDER,
    isCctpFundingEnabled: () => cctpEnabled,
  };
}

function legacyTransfer(to: Address): Hex {
  return encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, 5_000_000n] });
}

function cctpDeposit(recipient: Address, mintRecipient: Address = FORWARDER): Hex {
  return encodeFunctionData({
    abi: CCTP_EXTENSION_ABI,
    functionName: "batchDepositForBurnWithAuth",
    args: [
      {
        amount: 5_000_000n,
        authValidAfter: 0n,
        authValidBefore: 1n,
        authNonce: pad("0x01"),
        v: 27,
        r: pad("0x02"),
        s: pad("0x03"),
      },
      {
        amount: 5_000_000n,
        destinationDomain: 19,
        mintRecipient: pad(mintRecipient),
        destinationCaller: pad(FORWARDER),
        maxFee: 0n,
        minFinalityThreshold: 1000,
        hookData: encodeForwardHookData(recipient, 0),
      },
    ],
  });
}

describe("isOwnAccountDepositTransaction —— 只认资金流向 master 自己 HyperCore 账户的充值交易", () => {
  it("legacy：USDC.transfer(Bridge2) ⇒ true（Bridge2 按发送方入账）", () => {
    expect(
      isOwnAccountDepositTransaction(network(), MASTER, { to: USDC, data: legacyTransfer(BRIDGE) }),
    ).toBe(true);
  });

  it("legacy：USDC.transfer 到别的地址 ⇒ false", () => {
    expect(
      isOwnAccountDepositTransaction(network(), MASTER, {
        to: USDC,
        data: legacyTransfer(ATTACKER),
      }),
    ).toBe(false);
  });

  it("CCTP：forwarder 收、hookData 转发给 master ⇒ true", () => {
    expect(
      isOwnAccountDepositTransaction(network(), MASTER, {
        to: EXTENSION,
        data: cctpDeposit(MASTER),
      }),
    ).toBe(true);
  });

  it.each([
    ["hookData 转发给别人", cctpDeposit(ATTACKER)],
    ["mintRecipient 不是 forwarder", cctpDeposit(MASTER, ATTACKER)],
  ])("CCTP：%s ⇒ false", (_label, data) => {
    expect(isOwnAccountDepositTransaction(network(), MASTER, { to: EXTENSION, data })).toBe(false);
  });

  it("CCTP 闸关时不认 CCTP 交易", () => {
    expect(
      isOwnAccountDepositTransaction(network(false), MASTER, {
        to: EXTENSION,
        data: cctpDeposit(MASTER),
      }),
    ).toBe(false);
  });

  it.each([
    ["带 value", { to: USDC, data: legacyTransfer(BRIDGE), value: "0x1" }],
    ["目标合约不认识", { to: ATTACKER, data: legacyTransfer(BRIDGE) }],
    ["calldata 解不开", { to: USDC, data: "0xdeadbeef" }],
    ["没有 calldata", { to: USDC }],
  ] as const)("%s ⇒ false", (_label, transaction) => {
    expect(isOwnAccountDepositTransaction(network(), MASTER, transaction)).toBe(false);
  });
});
