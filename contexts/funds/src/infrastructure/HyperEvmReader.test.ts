import { describe, expect, it, vi } from "vitest";

import type { CoreEvmTransferAsset } from "../domain/CoreEvmTransferAsset";
import {
  quoteCoreToEvmGas,
  quoteEvmToCoreGas,
  readHyperEvmBalances,
  readHyperEvmBalancesBatch,
} from "./HyperEvmReader";

const OWNER = "0x1111111111111111111111111111111111111111" as const;
const CONTRACT = "0x3333333333333333333333333333333333333333" as const;

function asset(kind: "erc20" | "native" = "erc20"): CoreEvmTransferAsset {
  return {
    name: kind === "native" ? "HYPE" : "PURR",
    displayName: kind === "native" ? "HYPE" : "PURR",
    tokenIndex: 200,
    tokenId: "0xtoken",
    hyperliquidToken: `${kind === "native" ? "HYPE" : "PURR"}:0xtoken`,
    systemAddress:
      kind === "native"
        ? "0x2222222222222222222222222222222222222222"
        : "0x20000000000000000000000000000000000000c8",
    kind,
    evmContractAddress: kind === "native" ? null : CONTRACT,
    coreDepositWalletAddress: null,
    coreWeiDecimals: 5,
    evmWeiDecimals: kind === "native" ? 18 : 15,
    extraWeiDecimals: kind === "native" ? 13 : 10,
    transferableDecimals: 5,
  };
}

const NATIVE_USDC = "0x2B3370eE501B4a559b57D449569354196457D8Ab" as const;
const CORE_DEPOSIT_WALLET = "0x0b80659a4076e9e93c7dbe0f10675a16a3e5c206" as const;

function usdcAsset(): CoreEvmTransferAsset {
  return {
    name: "USDC",
    displayName: "USDC",
    tokenIndex: 0,
    tokenId: "0xusdc",
    hyperliquidToken: "USDC:0xusdc",
    systemAddress: "0x2000000000000000000000000000000000000000",
    kind: "coreDepositWallet",
    evmContractAddress: NATIVE_USDC,
    coreDepositWalletAddress: CORE_DEPOSIT_WALLET,
    coreWeiDecimals: 8,
    evmWeiDecimals: 6,
    extraWeiDecimals: -2,
    transferableDecimals: 6,
  };
}

function client() {
  return {
    getBalance: vi.fn().mockResolvedValue(2_000_000_000_000_000_000n),
    readContract: vi.fn().mockResolvedValue(1_234_560_000_000_000n),
    multicall: vi.fn().mockResolvedValue([]),
    getGasPrice: vi.fn().mockResolvedValue(1_000_000_000n),
    estimateGas: vi.fn().mockResolvedValue(50_000n),
    waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: "success" }),
  };
}

describe("readHyperEvmBalances", () => {
  it("ERC-20 用 balanceOf，gas 余额始终读 native HYPE", async () => {
    const rpc = client();
    const result = await readHyperEvmBalances(rpc, OWNER, asset());

    expect(result.token.toFixed()).toBe("1.23456");
    expect(result.hype.toFixed()).toBe("2");
    expect(rpc.readContract).toHaveBeenCalledWith(
      expect.objectContaining({ address: CONTRACT, functionName: "balanceOf", args: [OWNER] }),
    );
  });

  it("USDC 查原生 USDC 的 balanceOf，不查 CoreDepositWallet（后者不是 ERC-20，恒 revert）", async () => {
    const rpc = client();
    rpc.readContract.mockResolvedValue(22_000_000n);

    const result = await readHyperEvmBalances(rpc, OWNER, usdcAsset());

    expect(result.token.toFixed()).toBe("22");
    expect(rpc.readContract).toHaveBeenCalledWith(
      expect.objectContaining({ address: NATIVE_USDC, functionName: "balanceOf" }),
    );
  });

  it("HYPE token 复用 native balance，不发 ERC-20 call", async () => {
    const rpc = client();
    const result = await readHyperEvmBalances(rpc, OWNER, asset("native"));

    expect(result.token.toFixed()).toBe("2");
    expect(result.hype.toFixed()).toBe("2");
    expect(rpc.readContract).not.toHaveBeenCalled();
  });
});

describe("readHyperEvmBalancesBatch", () => {
  it("native 走单次 getBalance，ERC-20 合一次 multicall，单项失败按 0 兜底", async () => {
    const rpc = client();
    rpc.multicall.mockResolvedValue([
      { status: "success", result: 1_234_560_000_000_000n },
      { status: "failure" },
    ]);
    const purr = asset("erc20");
    const usdc = { ...usdcAsset(), tokenIndex: 1 };
    const hype = { ...asset("native"), tokenIndex: 150 };

    const balances = await readHyperEvmBalancesBatch(rpc, OWNER, [purr, usdc, hype]);

    expect(balances.get(purr.tokenIndex)?.toFixed()).toBe("1.23456");
    expect(balances.get(usdc.tokenIndex)?.toFixed()).toBe("0");
    expect(balances.get(hype.tokenIndex)?.toFixed()).toBe("2");
    expect(rpc.multicall).toHaveBeenCalledWith(
      expect.objectContaining({
        contracts: [
          expect.objectContaining({ address: CONTRACT, functionName: "balanceOf" }),
          expect.objectContaining({ address: usdc.evmContractAddress, functionName: "balanceOf" }),
        ],
        allowFailure: true,
      }),
    );
  });

  it("空批次不发 multicall", async () => {
    const rpc = client();
    const hype = asset("native");

    const balances = await readHyperEvmBalancesBatch(rpc, OWNER, [hype]);

    expect(balances.get(hype.tokenIndex)?.toFixed()).toBe("2");
    expect(rpc.multicall).not.toHaveBeenCalled();
  });
});

describe("HyperEVM gas quote", () => {
  it("Core→EVM = 200k × 下一 small block base gas", async () => {
    const quote = await quoteCoreToEvmGas(client());
    expect(quote.gasLimit).toBe(200_000n);
    expect(quote.gasPriceWei).toBe(1_000_000_000n);
    expect(quote.costHype.toFixed()).toBe("0.0002");
  });

  it("EVM→Core 用对应交易 estimateGas × gasPrice", async () => {
    const rpc = client();
    const quote = await quoteEvmToCoreGas(rpc, OWNER, asset("native"), "0.1");
    expect(quote.costHype.toFixed()).toBe("0.00005");
    expect(rpc.estimateGas).toHaveBeenCalledWith({
      account: OWNER,
      to: "0x2222222222222222222222222222222222222222",
      value: 100_000_000_000_000_000n,
      data: undefined,
    });
  });
});

describe("HyperEVM gas quote · CoreDepositWallet", () => {
  it("allowance 不足：approve estimateGas + deposit 固定兜底 150k", async () => {
    const rpc = client();
    rpc.readContract.mockResolvedValue(0n);

    const quote = await quoteEvmToCoreGas(rpc, OWNER, usdcAsset(), "1");

    expect(quote.gasLimit).toBe(200_000n);
    expect(rpc.estimateGas).toHaveBeenCalledTimes(1);
    expect(rpc.estimateGas).toHaveBeenCalledWith(expect.objectContaining({ to: NATIVE_USDC }));
  });

  it("allowance 已够：直接对 deposit estimateGas", async () => {
    const rpc = client();
    rpc.readContract.mockResolvedValue(1_000_000n);

    const quote = await quoteEvmToCoreGas(rpc, OWNER, usdcAsset(), "1");

    expect(quote.gasLimit).toBe(50_000n);
    expect(rpc.estimateGas).toHaveBeenCalledWith(
      expect.objectContaining({ to: CORE_DEPOSIT_WALLET }),
    );
  });
});
