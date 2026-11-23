import type { Page } from "@playwright/test";
import {
  decodeFunctionData,
  encodeFunctionData,
  encodeFunctionResult,
  erc20Abi,
  multicall3Abi,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { E2E_DEV_PK } from "../devIdentity";

const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11";
const TESTNET_USDC = "0x2b3370ee501b4a559b57d449569354196457d8ab";
const OWNER = privateKeyToAccount(E2E_DEV_PK).address;
const BALANCE_OF_DATA = encodeFunctionData({
  abi: erc20Abi,
  functionName: "balanceOf",
  args: [OWNER],
});
const ZERO_WORD: `0x${string}` = `0x${"0".repeat(64)}`;

interface BalanceRequest {
  readonly id?: unknown;
  readonly method?: string;
  readonly params?: readonly unknown[];
}

export interface HyperEvmBalanceMockHandle {
  assertNoUnknownMethods(): void;
}

/** Portfolio 预热的 HyperEVM 余额只读边界；未认领的方法（含写请求）必须使夹具失败。 */
export async function installHyperEvmBalanceMock(page: Page): Promise<HyperEvmBalanceMockHandle> {
  const unknownMethods = new Set<string>();
  const answer = (request: BalanceRequest) => {
    const id = request.id ?? null;
    if (
      request.method === "eth_getBalance" &&
      typeof request.params?.[0] === "string" &&
      request.params[0].toLowerCase() === OWNER.toLowerCase() &&
      request.params[1] === "latest"
    ) {
      return { jsonrpc: "2.0", id, result: "0x0" };
    }
    if (request.method === "eth_call" && request.params?.[1] === "latest") {
      const call = request.params[0] as { readonly to?: string; readonly data?: `0x${string}` };
      if (call.to?.toLowerCase() === MULTICALL3 && call.data?.startsWith("0x82ad56cb")) {
        const decoded = decodeFunctionData({ abi: multicall3Abi, data: call.data });
        if (
          decoded.functionName === "aggregate3" &&
          decoded.args[0].every(
            (entry) =>
              entry.target.toLowerCase() === TESTNET_USDC &&
              entry.callData.toLowerCase() === BALANCE_OF_DATA.toLowerCase(),
          )
        ) {
          return {
            jsonrpc: "2.0",
            id,
            result: encodeFunctionResult({
              abi: multicall3Abi,
              functionName: "aggregate3",
              result: decoded.args[0].map(() => ({ success: true, returnData: ZERO_WORD })),
            }),
          };
        }
      }
    }
    unknownMethods.add(String(request.method));
    return { jsonrpc: "2.0", id, error: { code: -32601, message: "未认领的 HyperEVM 只读 RPC" } };
  };

  await page.route(/^https:\/\/rpc\.hyperliquid-testnet\.xyz\/evm$/, async (route) => {
    const body = route.request().postDataJSON() as BalanceRequest | readonly BalanceRequest[];
    await route.fulfill({
      json: Array.isArray(body) ? body.map(answer) : answer(body as BalanceRequest),
    });
  });

  return {
    assertNoUnknownMethods() {
      if (unknownMethods.size === 0) return;
      throw new Error(`HyperEVM e2e mock 遇到未认领 RPC：${[...unknownMethods].join(", ")}`);
    },
  };
}
