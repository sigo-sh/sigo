import { describe, expect, it } from "vitest";

import {
  unitWithdrawChainFamily,
  validateUnitWithdrawDestination,
} from "./unitWithdrawDestination";

describe("unitWithdrawChainFamily", () => {
  it("按 manifest chain.id 分派到地址格式族", () => {
    expect(unitWithdrawChainFamily("bitcoin")).toBe("bitcoin");
    expect(unitWithdrawChainFamily("solana")).toBe("solana");
    expect(unitWithdrawChainFamily("zcash")).toBe("zcash");
    expect(unitWithdrawChainFamily("ethereum")).toBe("evm");
    expect(unitWithdrawChainFamily("avalanche")).toBe("evm");
    expect(unitWithdrawChainFamily("monad")).toBe("evm");
    expect(unitWithdrawChainFamily("plasma")).toBe("evm");
    expect(unitWithdrawChainFamily("base")).toBe("evm");
  });

  it("未知链系 fail closed 为 null", () => {
    expect(unitWithdrawChainFamily("unknown-chain")).toBeNull();
  });
});

describe("validateUnitWithdrawDestination — 空值", () => {
  it("空字符串（含纯空白）报 empty", () => {
    expect(validateUnitWithdrawDestination("bitcoin", "", "mainnet")).toBe("empty");
    expect(validateUnitWithdrawDestination("bitcoin", "   ", "mainnet")).toBe("empty");
  });
});

describe("validateUnitWithdrawDestination — Bitcoin bech32", () => {
  // 真实 mainnet P2WPKH 地址（BIP-173 官方测试向量之一）
  const MAINNET_SEGWIT_V0 = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
  // 真实 mainnet Taproot（bech32m）地址
  const MAINNET_TAPROOT = "bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr";
  const TESTNET_SEGWIT_V0 = "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx";

  it("放行合法 mainnet segwit v0 与 Taproot(bech32m) 地址", () => {
    expect(validateUnitWithdrawDestination("bitcoin", MAINNET_SEGWIT_V0, "mainnet")).toBeNull();
    expect(validateUnitWithdrawDestination("bitcoin", MAINNET_TAPROOT, "mainnet")).toBeNull();
  });

  it("放行合法 testnet 地址，且 mainnet 地址在 testnet 网络下判非法（前缀不匹配）", () => {
    expect(validateUnitWithdrawDestination("bitcoin", TESTNET_SEGWIT_V0, "testnet")).toBeNull();
    expect(validateUnitWithdrawDestination("bitcoin", MAINNET_SEGWIT_V0, "testnet")).toBe(
      "invalid-format",
    );
  });

  it("单字符改动破坏校验和 ⇒ invalid-format", () => {
    const corrupted =
      MAINNET_SEGWIT_V0.slice(0, -1) + (MAINNET_SEGWIT_V0.endsWith("t") ? "x" : "t");
    expect(validateUnitWithdrawDestination("bitcoin", corrupted, "mainnet")).toBe("invalid-format");
  });

  it("混大小写非法（BIP-173 禁止混排）", () => {
    expect(
      validateUnitWithdrawDestination(
        "bitcoin",
        "bc1Qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
        "mainnet",
      ),
    ).toBe("invalid-format");
  });

  it("非 BTC 地址（如 EVM）判非法", () => {
    expect(
      validateUnitWithdrawDestination(
        "bitcoin",
        "0x0000000000000000000000000000000000dEaD",
        "mainnet",
      ),
    ).toBe("invalid-format");
  });
});

describe("validateUnitWithdrawDestination — Solana base58", () => {
  const VALID = "So11111111111111111111111111111111111111112";

  it("32 字节的合法 base58 公钥放行", () => {
    expect(validateUnitWithdrawDestination("solana", VALID, "mainnet")).toBeNull();
  });

  it("含非 base58 字符（0/O/I/l）判非法", () => {
    expect(validateUnitWithdrawDestination("solana", "0OIl", "mainnet")).toBe("invalid-format");
  });

  it("解出字节数不是 32 判非法", () => {
    expect(validateUnitWithdrawDestination("solana", "abc", "mainnet")).toBe("invalid-format");
  });
});

describe("validateUnitWithdrawDestination — EVM checksum", () => {
  const CHECKSUMMED = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";

  it("正确 checksum 地址放行", () => {
    expect(validateUnitWithdrawDestination("ethereum", CHECKSUMMED, "mainnet")).toBeNull();
    expect(validateUnitWithdrawDestination("avalanche", CHECKSUMMED, "mainnet")).toBeNull();
    expect(validateUnitWithdrawDestination("monad", CHECKSUMMED, "mainnet")).toBeNull();
    expect(validateUnitWithdrawDestination("plasma", CHECKSUMMED, "mainnet")).toBeNull();
    expect(validateUnitWithdrawDestination("base", CHECKSUMMED, "mainnet")).toBeNull();
  });

  it("全小写放行（EIP-55 未强制大小写时按规范有效）", () => {
    expect(
      validateUnitWithdrawDestination("ethereum", CHECKSUMMED.toLowerCase(), "mainnet"),
    ).toBeNull();
  });

  it("checksum 大小写错误判非法", () => {
    const wrongCase = "0xD8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
    expect(validateUnitWithdrawDestination("ethereum", wrongCase, "mainnet")).toBe(
      "invalid-format",
    );
  });

  it("非 0x40hex 地址判非法", () => {
    expect(validateUnitWithdrawDestination("ethereum", "not-an-address", "mainnet")).toBe(
      "invalid-format",
    );
  });
});

describe("validateUnitWithdrawDestination — Zcash transparent", () => {
  // 真实 mainnet t1 地址（协议文档示例）
  const MAINNET_T1 = "t1XVXWCvpMgBvUaydNveRUgEfvutJzcNKMR";

  it("mainnet t1 地址放行", () => {
    expect(validateUnitWithdrawDestination("zcash", MAINNET_T1, "mainnet")).toBeNull();
  });

  it("mainnet 地址在 testnet 网络下判非法（版本字节不匹配）", () => {
    expect(validateUnitWithdrawDestination("zcash", MAINNET_T1, "testnet")).toBe("invalid-format");
  });

  it("解出字节数不对判非法", () => {
    expect(validateUnitWithdrawDestination("zcash", "abc", "mainnet")).toBe("invalid-format");
  });
});

describe("validateUnitWithdrawDestination — 未知链系 fail closed", () => {
  it("manifest 未覆盖的 chain.id 一律判非法，不猜格式", () => {
    expect(validateUnitWithdrawDestination("unknown-chain", "anything", "mainnet")).toBe(
      "invalid-format",
    );
  });
});
