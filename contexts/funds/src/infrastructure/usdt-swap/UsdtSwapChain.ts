/**
 * UsdtSwapChain — USDT 兑换充值在 Arbitrum 上的读写端口（SIGLA-879）。
 *
 * 读（allowance / 余额 / receipt）走公共 RPC，与写路径分离；写（approve / swap）经用户钱包
 * provider `eth_sendTransaction`。approve **只批本笔精确额度**（ADR-0145 决策 5，禁止无限授权）。
 */
import type BigNumber from "bignumber.js";
import { createPublicClient, encodeFunctionData, erc20Abi, http, type Hex } from "viem";

import type { SessionWallet } from "@sigla/account";
import { ensureWalletChain, sendEvmTransaction } from "@sigla/account/server";
import type { Address } from "@sigla/shared-kernel";

import { fromUsdcUnits } from "../../domain/deposit/depositAmount";
import type { UsdtSwapTransaction } from "../../domain/usdt-swap/UsdtSwapQuote";

export interface UsdtSwapChainToken {
  readonly address: Address;
  readonly decimals: number;
}

export interface UsdtSwapChain {
  readUsdtBalance(): Promise<BigNumber>;
  readUsdcBalance(): Promise<BigNumber>;
  readAllowance(spender: Address): Promise<bigint>;
  sendApprove(spender: Address, amountUnits: bigint): Promise<Hex>;
  sendSwap(transaction: UsdtSwapTransaction): Promise<Hex>;
  waitForReceipt(hash: Hex): Promise<"success" | "reverted">;
}

export interface CreateUsdtSwapChainParams {
  readonly wallet: SessionWallet;
  readonly rpcUrl: string;
  readonly chainId: number;
  readonly usdt: UsdtSwapChainToken;
  readonly usdc: UsdtSwapChainToken;
}

function requireHash(value: unknown): Hex {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error("UsdtSwapChain: provider returned invalid tx hash");
  }
  return value as Hex;
}

export function createUsdtSwapChain({
  wallet,
  rpcUrl,
  chainId,
  usdt,
  usdc,
}: CreateUsdtSwapChainParams): UsdtSwapChain {
  const client = createPublicClient({ transport: http(rpcUrl) });

  const readBalance = async (token: UsdtSwapChainToken) =>
    fromUsdcUnits(
      await client.readContract({
        address: token.address,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [wallet.address],
      }),
      token.decimals,
    );

  const send = async (transaction: { to: Address; data: Hex; gas?: Hex }): Promise<Hex> => {
    const provider = await wallet.getEthereumProvider();
    // 外部与内嵌钱包一视同仁：先对齐链，发送端口再回读 eth_chainId 断言（SIGLA-1398 包 F）。
    await ensureWalletChain(wallet, chainId);
    return requireHash(
      await sendEvmTransaction({
        provider,
        chainId,
        tx: { from: wallet.address, value: "0x0", ...transaction },
      }),
    );
  };

  return {
    readUsdtBalance: () => readBalance(usdt),
    readUsdcBalance: () => readBalance(usdc),
    readAllowance: (spender) =>
      client.readContract({
        address: usdt.address,
        abi: erc20Abi,
        functionName: "allowance",
        args: [wallet.address, spender],
      }),
    sendApprove: (spender, amountUnits) =>
      send({
        to: usdt.address,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: "approve",
          args: [spender, amountUnits],
        }),
      }),
    sendSwap: (transaction) =>
      send({
        to: transaction.to,
        data: transaction.data,
        ...(transaction.gas === null ? {} : { gas: transaction.gas }),
      }),
    waitForReceipt: async (hash) => (await client.waitForTransactionReceipt({ hash })).status,
  };
}
