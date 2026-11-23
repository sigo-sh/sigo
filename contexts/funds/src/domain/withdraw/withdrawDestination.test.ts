import { describe, expect, it } from "vitest";

import { NetworkConfig, type Network } from "@sigla/shared-kernel";

import { validateWithdrawDestination } from "./withdrawDestination";

const MASTER = "0x7fea6971eb1663623690edbb779a05dd9440d824";
/** EIP-55 校验和正确的混排地址（vitalik.eth）。 */
const CHECKSUMMED = "0xAb5801a7D398351b8bE11C439e05C5B3259aeC9B";

function networkOf(network: Network): NetworkConfig {
  const config = new NetworkConfig(null);
  config.switchNetwork(network);
  return config;
}

describe.each(["mainnet", "testnet"] as const)("validateWithdrawDestination（%s）", (name) => {
  const network = networkOf(name);
  const validate = (destination: string) => validateWithdrawDestination({ destination, network });

  it("合法地址放行：校验和正确的混排、全小写、全大写；首尾空白不算错", () => {
    expect(validate(CHECKSUMMED)).toBeNull();
    expect(validate(CHECKSUMMED.toLowerCase())).toBeNull();
    expect(validate(`0x${CHECKSUMMED.slice(2).toUpperCase()}`)).toBeNull();
    expect(validate(`  ${CHECKSUMMED}  `)).toBeNull();
  });

  it("空 ⇒ empty", () => {
    expect(validate("")).toBe("empty");
    expect(validate("   ")).toBe("empty");
  });

  it("格式错误 / 校验和错误 ⇒ invalid-format", () => {
    expect(validate("0x1234")).toBe("invalid-format");
    expect(validate(CHECKSUMMED.slice(2))).toBe("invalid-format");
    expect(validate(`${CHECKSUMMED.slice(0, -1)}g`)).toBe("invalid-format");
    // 改一个字母的大小写，校验和即不成立。
    expect(validate(CHECKSUMMED.replace("Ab58", "ab58"))).toBe("invalid-format");
  });

  it("零地址 ⇒ zero-address", () => {
    expect(validate("0x0000000000000000000000000000000000000000")).toBe("zero-address");
  });

  it.each([
    ["USDC 系统地址 0x2000…0000", "0x2000000000000000000000000000000000000000"],
    ["派生系统地址 0x2000…00c5", "0x20000000000000000000000000000000000000c5"],
    ["HYPE 系统地址 0x2222…2222", "0x2222222222222222222222222222222222222222"],
  ])("HyperCore %s ⇒ hypercore-system-address", (_label, address) => {
    expect(validate(address)).toBe("hypercore-system-address");
  });

  it("以 0x20 开头的普通用户地址不误判为系统地址", () => {
    expect(validate("0x20ab5801a7d398351b8be11c439e05c5b3259aec")).toBeNull();
  });

  it.each([
    ["Legacy bridge", () => network.getLegacyBridgeAddress()],
    ["CCTP extension", () => network.getCctpExtensionAddress()],
    ["CCTP MessageTransmitterV2", () => network.getCctpMessageTransmitterAddress()],
  ])("%s ⇒ bridge-contract（大小写变体同样拦）", (_label, address) => {
    expect(validate(address())).toBe("bridge-contract");
    expect(validate(address().toLowerCase())).toBe("bridge-contract");
  });

  it.each([
    ["Circle USDC", () => network.getCircleUsdcAddress()],
    ["Legacy USDC", () => network.getLegacyUsdcAddress()],
  ])("%s ⇒ usdc-contract（大小写变体同样拦）", (_label, address) => {
    expect(validate(address())).toBe("usdc-contract");
    expect(validate(address().toLowerCase())).toBe("usdc-contract");
  });

  it("未传 master（外部钱包口径）⇒ 自身地址放行", () => {
    expect(validate(MASTER)).toBeNull();
  });
});

describe("validateWithdrawDestination · own-master（SIGLA-1393 #6）", () => {
  const network = networkOf("testnet");
  const validate = (destination: string, master: string | null) =>
    validateWithdrawDestination({ destination, network, master });

  it("内嵌钱包填自己的 master（大小写 / 空白不敏感）⇒ own-master", () => {
    expect(validate(MASTER, MASTER)).toBe("own-master");
    expect(validate(` ${MASTER.toUpperCase().replace("0X", "0x")} `, MASTER)).toBe("own-master");
  });

  it("别的地址 / master 未知 ⇒ 不拦", () => {
    expect(validate(CHECKSUMMED, MASTER)).toBeNull();
    expect(validate(MASTER, null)).toBeNull();
  });

  it("其它拦截优先 / 不回归：空 / 格式错仍按原因返回", () => {
    expect(validate("", MASTER)).toBe("empty");
    expect(validate("0x1234", MASTER)).toBe("invalid-format");
  });
});
