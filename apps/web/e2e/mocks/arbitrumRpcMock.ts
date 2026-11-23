import type { Page } from "@playwright/test";

const ARBITRUM_SEPOLIA_RPC = /sepolia-rollup\.arbitrum\.io\/rpc/;
/** 两条 USDC funding route 各自的余额 token：legacy 用 USDC2，CCTP 用 Circle 原生 USDC。 */
const TESTNET_USDC = "0x1baabb04529d43a73232b713c0fe471f7c7334d5";
const TESTNET_CIRCLE_USDC = "0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d";
const BALANCE_OF_SELECTOR = "0x70a08231";
const ZERO_WORD = `0x${"0".repeat(64)}`;

export interface ArbitrumRpcMockHandle {
  assertNoUnknownMethods(): void;
}

/** Deposit/Withdraw 只读链状态的确定性 Arbitrum Sepolia 网络边界。 */
export async function installArbitrumRpcMock(page: Page): Promise<ArbitrumRpcMockHandle> {
  const unknownMethods = new Set<string>();

  const answer = (request: {
    readonly id?: unknown;
    readonly method?: string;
    readonly params?: ReadonlyArray<unknown>;
  }) => {
    const id = request.id ?? null;
    const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });

    switch (request.method) {
      case "eth_chainId":
        return ok("0x66eee");
      case "eth_getCode":
        return ok("0x");
      case "eth_call": {
        const call = (request.params?.[0] ?? {}) as {
          readonly to?: string;
          readonly data?: string;
        };
        const to = call.to?.toLowerCase();
        const data = call.data?.toLowerCase() ?? "";
        const isFundingToken = to === TESTNET_USDC || to === TESTNET_CIRCLE_USDC;
        if (isFundingToken && data.startsWith(BALANCE_OF_SELECTOR) && data.length === 74) {
          return ok(ZERO_WORD);
        }
        unknownMethods.add(
          `eth_call ${to ?? "<missing-to>"} ${data.slice(0, 10) || "<missing-data>"}`,
        );
        return { jsonrpc: "2.0", id, error: { code: -32602, message: "未认领的 e2e eth_call" } };
      }
      case "eth_getBalance":
        return ok("0x0");
      case "eth_blockNumber":
        return ok("0x1");
      default:
        unknownMethods.add(String(request.method));
        return { jsonrpc: "2.0", id, error: { code: -32601, message: "未认领的 e2e RPC" } };
    }
  };

  await page.route(ARBITRUM_SEPOLIA_RPC, async (route) => {
    const body = route.request().postDataJSON() as
      | { readonly id?: unknown; readonly method?: string }
      | ReadonlyArray<{
          readonly id?: unknown;
          readonly method?: string;
          readonly params?: ReadonlyArray<unknown>;
        }>;
    const response = Array.isArray(body)
      ? body.map(answer)
      : answer(body as { readonly id?: unknown; readonly method?: string });
    await route.fulfill({ json: response as object });
  });

  return {
    assertNoUnknownMethods() {
      if (unknownMethods.size === 0) return;
      throw new Error(
        `Arbitrum e2e mock 遇到未认领 RPC：\n${[...unknownMethods]
          .map((method) => `  · ${method}`)
          .join("\n")}`,
      );
    },
  };
}
