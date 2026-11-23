import BigNumber from "bignumber.js";
import { encodeFunctionData, erc20Abi, parseAbi } from "viem";
import { describe, expect, it, vi } from "vitest";

import type { SessionWallet } from "@sigla/account";
import { createLocalWalletSource } from "@sigla/account/server";

import type { CoreEvmTransferAsset } from "../domain/CoreEvmTransferAsset";
import {
  withdrawSubmissionDisposition,
  WithdrawWriteError,
} from "../domain/withdraw/WithdrawError";
import {
  buildCoreDepositWalletApproval,
  buildEvmToCoreTransaction,
  executeCoreToEvm,
  executeEvmToCore,
  validateCoreEvmGas,
} from "./CoreEvmTransferExecutor";
import type { HyperEvmReaderClient } from "./HyperEvmReader";

const OWNER = "0x1111111111111111111111111111111111111111" as const;
const SYSTEM = "0x20000000000000000000000000000000000000c8" as const;
const CONTRACT = "0x3333333333333333333333333333333333333333" as const;
const USDC_SYSTEM = "0x2000000000000000000000000000000000000000" as const;
const NATIVE_USDC = "0xb88339CB7199b77E23DB6E890353E22632Ba630f" as const;
const CORE_DEPOSIT_WALLET = "0x6b9e773128f453f5c2c60935ee2de2cbc5390a24" as const;

function usdcAsset(): CoreEvmTransferAsset {
  return {
    name: "USDC",
    displayName: "USDC",
    tokenIndex: 0,
    tokenId: "0x6d1e7cde53ba9467b783cb7c530ce054",
    hyperliquidToken: "USDC:0x6d1e7cde53ba9467b783cb7c530ce054",
    systemAddress: USDC_SYSTEM,
    kind: "coreDepositWallet",
    evmContractAddress: NATIVE_USDC,
    coreDepositWalletAddress: CORE_DEPOSIT_WALLET,
    coreWeiDecimals: 8,
    evmWeiDecimals: 6,
    extraWeiDecimals: -2,
    transferableDecimals: 6,
  };
}

function fakeReader(
  allowance: bigint,
  approvalStatus: "success" | "reverted" = "success",
): HyperEvmReaderClient {
  return {
    getBalance: vi.fn(),
    readContract: vi.fn().mockResolvedValue(allowance),
    multicall: vi.fn(),
    getGasPrice: vi.fn(),
    estimateGas: vi.fn(),
    waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: approvalStatus }),
  };
}

function asset(kind: "erc20" | "native" = "erc20"): CoreEvmTransferAsset {
  return {
    name: kind === "native" ? "HYPE" : "PURR",
    displayName: kind === "native" ? "HYPE" : "PURR",
    tokenIndex: 200,
    tokenId: "0xc4bf3f870c0e9465323c0b6ed28096c2",
    hyperliquidToken:
      kind === "native"
        ? "HYPE:0x7317beb7cceed72ef0b346074cc8e7ab"
        : "PURR:0xc4bf3f870c0e9465323c0b6ed28096c2",
    systemAddress: kind === "native" ? "0x2222222222222222222222222222222222222222" : SYSTEM,
    kind,
    evmContractAddress: kind === "native" ? null : CONTRACT,
    coreDepositWalletAddress: null,
    coreWeiDecimals: 5,
    evmWeiDecimals: kind === "native" ? 18 : 15,
    extraWeiDecimals: kind === "native" ? 13 : 10,
    transferableDecimals: 5,
  };
}

describe("executeCoreToEvm", () => {
  it("使用 master-signed sendAsset 从 spot 发到 token system address", async () => {
    const sendAsset = vi.fn().mockResolvedValue({ status: "ok" });

    await executeCoreToEvm({ sendAsset }, asset(), "1.23456");

    expect(sendAsset).toHaveBeenCalledWith({
      destination: SYSTEM,
      sourceDex: "spot",
      destinationDex: "spot",
      token: "PURR:0xc4bf3f870c0e9465323c0b6ed28096c2",
      amount: "1.23456",
      fromSubAccount: "",
    });
  });

  it("提交前把指数或带空白输入规范化为协议十进制字符串", async () => {
    const sendAsset = vi.fn().mockResolvedValue({ status: "ok" });

    await executeCoreToEvm({ sendAsset }, asset(), " 1e-5 ");

    expect(sendAsset).toHaveBeenCalledWith(expect.objectContaining({ amount: "0.00001" }));
  });

  it("返回实际提交的规范化金额（Withdrawal Flow 记它，账本核实按它精确比对）", async () => {
    const sendAsset = vi.fn().mockResolvedValue({ status: "ok" });

    await expect(executeCoreToEvm({ sendAsset }, asset(), " 1e-5 ")).resolves.toBe("0.00001");
  });
});

// ADR-0159 决策 7：失败分类下沉到执行器，与 WithdrawExecutor 同一套判据。
describe("executeCoreToEvm — 失败的落地口径", () => {
  const failWith = async (cause: unknown, amount = "1") => {
    const sendAsset = vi.fn().mockRejectedValueOnce(cause);
    const failure = (await executeCoreToEvm({ sendAsset }, asset(), amount).catch(
      (error: unknown) => error,
    )) as WithdrawWriteError;
    return { failure, sendAsset };
  };

  it("金额不可表示 ⇒ 签名前 preDispatch，不调 sendAsset", async () => {
    const sendAsset = vi.fn();
    const failure = (await executeCoreToEvm({ sendAsset }, asset(), "0.0000001").catch(
      (error: unknown) => error,
    )) as WithdrawWriteError;
    expect(failure).toBeInstanceOf(WithdrawWriteError);
    expect(failure.kind).toBe("preDispatch");
    expect(sendAsset).not.toHaveBeenCalled();
  });

  it("钱包拒签 ⇒ preDispatch（确定没发出）", async () => {
    const { failure } = await failWith(
      Object.assign(new Error("User rejected the request"), { code: 4001 }),
    );
    expect(failure.kind).toBe("preDispatch");
    expect(withdrawSubmissionDisposition(failure)).toBe("notSubmitted");
  });

  it("HL 结构化拒绝 ⇒ rejected（确定没成交）", async () => {
    const { failure } = await failWith(
      Object.assign(new Error("Insufficient balance"), {
        response: { status: "err", response: "Insufficient balance" },
      }),
    );
    expect(failure.kind).toBe("rejected");
    expect(withdrawSubmissionDisposition(failure)).toBe("notSubmitted");
  });

  it("传输层在途失败 ⇒ ambiguous（钱可能已出账，交给账本核实）", async () => {
    const { failure } = await failWith(new TypeError("Network request failed"));
    expect(failure.kind).toBe("ambiguous");
    expect(withdrawSubmissionDisposition(failure)).toBe("unknown");
    expect(failure.cause).toBeInstanceOf(TypeError);
  });
});

describe("buildEvmToCoreTransaction", () => {
  it("ERC-20 调 transfer(systemAddress, amountUnits)", () => {
    expect(buildEvmToCoreTransaction(asset(), "1.23456")).toEqual({
      to: CONTRACT,
      value: 0n,
      data: "0xa9059cbb00000000000000000000000020000000000000000000000000000000000000c8000000000000000000000000000000000000000000000000000462d366410000",
    });
  });

  it("CoreDepositWallet 调 deposit(amountUnits, Core Spot)，不对它 transfer", () => {
    expect(buildEvmToCoreTransaction(usdcAsset(), "1.5")).toEqual({
      to: CORE_DEPOSIT_WALLET,
      value: 0n,
      data: encodeFunctionData({
        abi: parseAbi(["function deposit(uint256 amount, uint32 destinationDex)"]),
        functionName: "deposit",
        args: [1_500_000n, 4_294_967_295],
      }),
    });
  });

  it("CoreDepositWallet 前置 approve 只批本笔精确额度给 CoreDepositWallet", () => {
    expect(buildCoreDepositWalletApproval(usdcAsset(), "1.5")).toEqual({
      to: NATIVE_USDC,
      value: 0n,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [CORE_DEPOSIT_WALLET, 1_500_000n],
      }),
    });
  });

  it("HYPE 向固定 system address 发送 native value", () => {
    expect(buildEvmToCoreTransaction(asset("native"), "0.1")).toEqual({
      to: "0x2222222222222222222222222222222222222222",
      value: 100_000_000_000_000_000n,
      data: undefined,
    });
  });
});

describe("executeEvmToCore", () => {
  it("切到 HyperEVM 998 后从 master 地址发送交易", async () => {
    let chainId = 421_614;
    const request = vi.fn(async ({ method }: { method: string }) => {
      if (method === "eth_chainId") return `0x${chainId.toString(16)}`;
      if (method === "wallet_switchEthereumChain") {
        chainId = 998;
        return null;
      }
      if (method === "eth_sendTransaction") return "0xabc";
      return null;
    });
    const wallet: SessionWallet = {
      address: OWNER,
      custody: "phone",
      label: "Test",
      getEthereumProvider: async () => ({ request }),
      switchChain: vi.fn(),
    };

    await expect(
      executeEvmToCore(wallet, 998, asset("native"), "0.1", fakeReader(0n)),
    ).resolves.toBe("0xabc");
    expect(request).toHaveBeenCalledWith({
      method: "eth_sendTransaction",
      params: [
        {
          from: OWNER,
          to: "0x2222222222222222222222222222222222222222",
          value: "0x16345785d8a0000",
          chainId: "0x3e6",
        },
      ],
    });
  });

  it("embedded master 也先确认 HyperEVM chain，不依赖 custody 跳过", async () => {
    let chainId = 421_614;
    const request = vi.fn(async ({ method }: { method: string }) => {
      if (method === "eth_chainId") return `0x${chainId.toString(16)}`;
      if (method === "wallet_switchEthereumChain") {
        chainId = 998;
        return null;
      }
      if (method === "eth_sendTransaction") return "0xabc";
      return null;
    });
    const wallet: SessionWallet = {
      address: OWNER,
      custody: "local",
      label: "Embedded",
      getEthereumProvider: async () => ({ request }),
      switchChain: vi.fn(),
    };

    await executeEvmToCore(wallet, 998, asset("native"), "0.1", fakeReader(0n));

    expect(request).toHaveBeenCalledWith(
      {
        method: "wallet_switchEthereumChain",
        params: [{ chainId: "0x3e6" }],
      },
      undefined,
    );
  });

  it("DEV local master 通过注入 sender 在 HyperEVM 998 广播", async () => {
    const sendTransaction = vi.fn().mockResolvedValue("0xabc");
    const wallet = createLocalWalletSource(
      "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
      { sendTransaction },
    );

    await expect(
      executeEvmToCore(wallet, 998, asset("native"), "0.001", fakeReader(0n)),
    ).resolves.toBe("0xabc");
    expect(sendTransaction).toHaveBeenCalledWith({
      chainId: 998,
      from: wallet.address,
      to: "0x2222222222222222222222222222222222222222",
      value: "0x38d7ea4c68000",
      data: undefined,
    });
  });
});

describe("executeEvmToCore · CoreDepositWallet", () => {
  function usdcWallet(chainOf: () => string = () => "0x3e6") {
    const request = vi.fn(async ({ method }: { method: string; params?: unknown }) => {
      if (method === "eth_chainId") return chainOf();
      if (method === "eth_sendTransaction") {
        return request.mock.calls.filter(([call]) => call.method === "eth_sendTransaction")
          .length === 1
          ? "0xa11"
          : "0xdep";
      }
      return null;
    });
    const wallet: SessionWallet = {
      address: OWNER,
      custody: "phone",
      label: "Test",
      getEthereumProvider: async () => ({ request }),
      switchChain: vi.fn(),
    };
    const sentTargets = () =>
      request.mock.calls
        .filter(([call]) => call.method === "eth_sendTransaction")
        .map(([call]) => (call.params as [{ to: string }])[0].to);
    return { wallet, sentTargets };
  }

  it("🔴 approve 与 deposit 之间链变了 ⇒ deposit 被拦下（每一笔各自断言 eth_chainId）", async () => {
    let chain = "0x3e6";
    const { wallet, sentTargets } = usdcWallet(() => chain);
    const reader = fakeReader(0n);
    vi.mocked(reader.waitForTransactionReceipt).mockImplementation(async () => {
      chain = "0x1"; // 用户在 approve 等上链期间手动切走
      return { status: "success" } as never;
    });

    await expect(executeEvmToCore(wallet, 998, usdcAsset(), "1.5", reader)).rejects.toMatchObject({
      name: "ChainSwitchError",
    });
    expect(sentTargets()).toEqual([NATIVE_USDC]);
  });

  it("allowance 不足：先 approve 并等上链，再 deposit，返回 deposit hash", async () => {
    const { wallet, sentTargets } = usdcWallet();
    const reader = fakeReader(0n);

    await expect(executeEvmToCore(wallet, 998, usdcAsset(), "1.5", reader)).resolves.toBe("0xdep");
    expect(sentTargets()).toEqual([NATIVE_USDC, CORE_DEPOSIT_WALLET]);
    expect(reader.waitForTransactionReceipt).toHaveBeenCalledWith({ hash: "0xa11" });
  });

  it("allowance 已够：直接 deposit，不再 approve", async () => {
    const { wallet, sentTargets } = usdcWallet();

    await executeEvmToCore(wallet, 998, usdcAsset(), "1.5", fakeReader(1_500_000n));

    expect(sentTargets()).toEqual([CORE_DEPOSIT_WALLET]);
  });

  it("签名步骤回调：需要 approve 时先报 approve、approve 上链后报 deposit（ADR-0158 决策 3）", async () => {
    const { wallet, sentTargets } = usdcWallet();
    const events: string[] = [];
    const onSigningStep = vi.fn((step: "approve" | "deposit") => {
      events.push(`${step}@${sentTargets().length}`);
    });

    await executeEvmToCore(wallet, 998, usdcAsset(), "1.5", fakeReader(0n), { onSigningStep });

    // approve 在第一笔发出前报；deposit 在 approve 上链后、第二笔发出前报。
    expect(events).toEqual(["approve@0", "deposit@1"]);
  });

  it("allowance 已够：不报任何签名步骤（单签）", async () => {
    const { wallet } = usdcWallet();
    const onSigningStep = vi.fn();

    await executeEvmToCore(wallet, 998, usdcAsset(), "1.5", fakeReader(1_500_000n), {
      onSigningStep,
    });

    expect(onSigningStep).not.toHaveBeenCalled();
  });

  it("approve revert：不发 deposit 并抛错", async () => {
    const { wallet, sentTargets } = usdcWallet();

    await expect(
      executeEvmToCore(wallet, 998, usdcAsset(), "1.5", fakeReader(0n, "reverted")),
    ).rejects.toThrow("USDC approval reverted");
    expect(sentTargets()).toEqual([NATIVE_USDC]);
  });
});

describe("validateCoreEvmGas", () => {
  it("非 HYPE token 仍要求同侧 HYPE gas 足够", () => {
    expect(validateCoreEvmGas(asset(), "1", new BigNumber("0.02"), new BigNumber("0.01"))).toEqual({
      valid: false,
      missingHype: new BigNumber("0.01"),
    });
  });

  it("转 HYPE 时 amount 与 gas 共同受余额约束", () => {
    expect(
      validateCoreEvmGas(asset("native"), "0.99", new BigNumber("0.02"), new BigNumber("1")),
    ).toEqual({ valid: false, missingHype: new BigNumber("0.01") });
  });
});
