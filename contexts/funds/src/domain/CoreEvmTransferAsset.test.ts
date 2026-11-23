import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  createCoreEvmTransferAsset,
  deriveCoreEvmSystemAddress,
  floorCoreEvmTransferBalance,
  getCoreEvmTransferMax,
  toCoreTransferAmount,
  toEvmTransferUnits,
  validateCoreEvmTransferAmount,
} from "./CoreEvmTransferAsset";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as const;

function linkedAsset(extraWeiDecimals = 10) {
  const result = createCoreEvmTransferAsset({
    name: "PURR",
    tokenIndex: 200,
    tokenId: "0xc4bf3f870c0e9465323c0b6ed28096c2",
    coreWeiDecimals: 5,
    evmContract: {
      address: "0x1111111111111111111111111111111111111111",
      extraWeiDecimals,
    },
    isHyperEvmNative: false,
    coreDepositWallet: {
      walletAddress: "0x6b9e773128f453f5c2c60935ee2de2cbc5390a24",
      usdcAddress: "0xb88339CB7199b77E23DB6E890353E22632Ba630f",
    },
  });
  if (!result.available) throw new Error(result.reason);
  return result.asset;
}

describe("deriveCoreEvmSystemAddress", () => {
  it("按 token index big-endian 规则派生 index 200", () => {
    expect(deriveCoreEvmSystemAddress(200)).toBe("0x20000000000000000000000000000000000000c8");
  });

  it.each([
    [0, "0x2000000000000000000000000000000000000000"],
    [65_535, "0x200000000000000000000000000000000000ffff"],
    [Number.MAX_SAFE_INTEGER, "0x200000000000000000000000001fffffffffffff"],
  ])("覆盖安全整数边界 %s", (index, expected) => {
    expect(deriveCoreEvmSystemAddress(index)).toBe(expected);
  });

  it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1])("拒绝非法 token index %s", (index) => {
    expect(() => deriveCoreEvmSystemAddress(index)).toThrow(RangeError);
  });
});

describe("createCoreEvmTransferAsset", () => {
  it("finalized ERC-20 metadata 生成完整 descriptor", () => {
    expect(linkedAsset()).toMatchObject({
      kind: "erc20",
      tokenIndex: 200,
      systemAddress: "0x20000000000000000000000000000000000000c8",
      coreWeiDecimals: 5,
      evmWeiDecimals: 15,
      transferableDecimals: 5,
      hyperliquidToken: "PURR:0xc4bf3f870c0e9465323c0b6ed28096c2",
    });
  });

  it("HYPE 零合约地址映射为 native linked 特例", () => {
    const result = createCoreEvmTransferAsset({
      name: "HYPE",
      tokenIndex: 150,
      tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
      coreWeiDecimals: 8,
      evmContract: { address: ZERO_ADDRESS, extraWeiDecimals: 10 },
      isHyperEvmNative: true,
      coreDepositWallet: {
        walletAddress: "0x6b9e773128f453f5c2c60935ee2de2cbc5390a24",
        usdcAddress: "0xb88339CB7199b77E23DB6E890353E22632Ba630f",
      },
    });

    expect(result).toEqual({
      available: true,
      asset: expect.objectContaining({
        kind: "native",
        systemAddress: "0x2222222222222222222222222222222222222222",
        evmWeiDecimals: 18,
      }),
    });
  });

  it("mainnet HYPE 的 evmContract 为 null 仍是 native：EVM 侧 18 位、可转精度取 Core 8 位", () => {
    // 2026-10-04 实测：mainnet spotMeta HYPE(150) `evmContract: null`，testnet 才给零地址。
    const result = createCoreEvmTransferAsset({
      name: "HYPE",
      tokenIndex: 150,
      tokenId: "0x0d01dc56dcaaca66ad901c959b4011ec",
      coreWeiDecimals: 8,
      evmContract: null,
      isHyperEvmNative: true,
      coreDepositWallet: {
        walletAddress: "0x6b9e773128f453f5c2c60935ee2de2cbc5390a24",
        usdcAddress: "0xb88339CB7199b77E23DB6E890353E22632Ba630f",
      },
    });

    expect(result).toEqual({
      available: true,
      asset: expect.objectContaining({
        kind: "native",
        systemAddress: "0x2222222222222222222222222222222222222222",
        evmContractAddress: null,
        evmWeiDecimals: 18,
        extraWeiDecimals: 10,
        transferableDecimals: 8,
      }),
    });
  });

  it("spotMeta 的 evmContract 命中 CoreDepositWallet（USDC）：余额走原生 USDC、deposit 走 CoreDepositWallet", () => {
    // 两网 spotMeta 实测：USDC evmContract = CoreDepositWallet（2026-10-02），大小写与 NetworkConfig 不同。
    const result = createCoreEvmTransferAsset({
      name: "USDC",
      tokenIndex: 0,
      tokenId: "0xeb62eee3685fc4c43992febcd9e75443",
      coreWeiDecimals: 8,
      evmContract: { address: "0x0b80659a4076e9e93c7dbe0f10675a16a3e5c206", extraWeiDecimals: -2 },
      isHyperEvmNative: false,
      coreDepositWallet: {
        walletAddress: "0x0B80659a4076E9E93C7DbE0f10675A16a3e5C206",
        usdcAddress: "0x2B3370eE501B4a559b57D449569354196457D8Ab",
      },
    });

    expect(result).toEqual({
      available: true,
      asset: expect.objectContaining({
        kind: "coreDepositWallet",
        systemAddress: "0x2000000000000000000000000000000000000000",
        evmContractAddress: "0x2B3370eE501B4a559b57D449569354196457D8Ab",
        coreDepositWalletAddress: "0x0b80659a4076e9e93c7dbe0f10675a16a3e5c206",
        evmWeiDecimals: 6,
        transferableDecimals: 6,
      }),
    });
  });

  it.each([
    [null, false, "unlinked"],
    [{ address: ZERO_ADDRESS, extraWeiDecimals: 10 }, false, "invalidMetadata"],
    [
      { address: "0x9b498C3c8A0b8CD8BA1D9851d40D186F1872b44E", extraWeiDecimals: 13 },
      true,
      "invalidMetadata",
    ],
    [{ address: ZERO_ADDRESS, extraWeiDecimals: 12 }, true, "invalidMetadata"],
  ] as const)("metadata 不可用时点击前返回原因", (evmContract, isNative, reason) => {
    expect(
      createCoreEvmTransferAsset({
        name: "PURR",
        tokenIndex: 1,
        tokenId: "0x01",
        coreWeiDecimals: 5,
        evmContract,
        isHyperEvmNative: isNative,
        coreDepositWallet: {
          walletAddress: "0x6b9e773128f453f5c2c60935ee2de2cbc5390a24",
          usdcAddress: "0xb88339CB7199b77E23DB6E890353E22632Ba630f",
        },
      }),
    ).toEqual({ available: false, reason });
  });
});

describe("Core/EVM transfer 精度与单位", () => {
  it.each([
    [10, 15, 5],
    [0, 5, 5],
    [-2, 3, 3],
  ])("extra=%s 时 EVM decimals=%s、共同可表示精度=%s", (extra, evm, common) => {
    const asset = linkedAsset(extra);
    expect(asset.evmWeiDecimals).toBe(evm);
    expect(asset.transferableDecimals).toBe(common);
  });

  it("正 extra 的 EVM units 必须整除 extra scale，避免尾数 burn", () => {
    const asset = linkedAsset(10);
    expect(toEvmTransferUnits(asset, "1.23456")).toBe(1_234_560_000_000_000n);
    expect(toCoreTransferAmount(asset, 1_234_560_000_000_000n)).toBe("1.23456");
    expect(() => toCoreTransferAmount(asset, 1_234_560_000_000_001n)).toThrow(RangeError);
  });

  it("负 extra 时拒绝 EVM 无法表示的 Core 尾数", () => {
    const asset = linkedAsset(-2);
    expect(validateCoreEvmTransferAmount(asset, "1.234", new BigNumber("2"))).toEqual({
      valid: true,
      amount: new BigNumber("1.234"),
    });
    expect(validateCoreEvmTransferAmount(asset, "1.2345", new BigNumber("2"))).toEqual({
      valid: false,
      reason: "unrepresentable",
    });
  });

  it.each(["", "abc", "0", "-1"])("拒绝非有限正数 %s", (amount) => {
    expect(validateCoreEvmTransferAmount(linkedAsset(), amount, new BigNumber("2"))).toEqual({
      valid: false,
      reason: "invalidAmount",
    });
  });

  it("拒绝超过源余额的金额", () => {
    expect(validateCoreEvmTransferAmount(linkedAsset(), "2.00001", new BigNumber("2"))).toEqual({
      valid: false,
      reason: "insufficientBalance",
    });
  });
});

describe("floorCoreEvmTransferBalance（SIGLA-1393 #5）", () => {
  it("末位需进位的余额向下量化，不超过 raw（toFixed 的 HALF_UP 会进成 …05）", () => {
    const asset = linkedAsset();
    expect(asset.transferableDecimals).toBe(5);
    expect(floorCoreEvmTransferBalance(asset, new BigNumber("10510.03504755"))).toBe("10510.03504");
  });

  it("按精度补零成定长串；负值落 0", () => {
    const asset = linkedAsset();
    expect(floorCoreEvmTransferBalance(asset, new BigNumber("2"))).toBe("2.00000");
    expect(floorCoreEvmTransferBalance(asset, new BigNumber("-1"))).toBe("0.00000");
  });
});

describe("getCoreEvmTransferMax", () => {
  it("非 HYPE 保留完整 token 源余额", () => {
    expect(
      getCoreEvmTransferMax(
        linkedAsset(),
        new BigNumber("2.345678"),
        new BigNumber("0.01"),
      ).toFixed(),
    ).toBe("2.34567");
  });

  it("转 HYPE 时扣除同侧 gas，MAX 不耗尽 gas", () => {
    const result = createCoreEvmTransferAsset({
      name: "HYPE",
      tokenIndex: 150,
      tokenId: "0xhype",
      coreWeiDecimals: 8,
      evmContract: { address: ZERO_ADDRESS, extraWeiDecimals: 10 },
      isHyperEvmNative: true,
      coreDepositWallet: {
        walletAddress: "0x6b9e773128f453f5c2c60935ee2de2cbc5390a24",
        usdcAddress: "0xb88339CB7199b77E23DB6E890353E22632Ba630f",
      },
    });
    if (!result.available) throw new Error(result.reason);

    expect(
      getCoreEvmTransferMax(result.asset, new BigNumber("1"), new BigNumber("0.00021")).toFixed(),
    ).toBe("0.99979");
  });
});
