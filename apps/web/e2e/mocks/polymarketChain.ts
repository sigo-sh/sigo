import type { Page } from "@playwright/test";
import { decodeFunctionData, encodeFunctionResult, numberToHex, parseUnits } from "viem";

/**
 * polymarketChain —— Polygon 只读 RPC 的确定性 mock（`PolygonChainReader` 的对面）。
 *
 * 🔴 **为什么必须 mock，而不是让它打公共节点**：确定性层的身份是 Hardhat 账户 #1
 * （`devIdentity.ts`，全网公开 key），其派生的 Polymarket 代理钱包 `0x5F4f…Ce6d` 的链上状态
 * **由外部世界决定**——实测它已被陌生人部署且 pUSD allowance 拉满，而 Polymarket 授权走 relayer
 * 是 **gasless** 的，任何人都能零成本改回去。不 mock，「门」走 `Ready` 还是 `NeedsEnableTrading`
 * 就成了掷骰子，且**翻面时不报错**。详见 `networkGuard.ts` 文件头。
 *
 * 在**网络边界**拦（守 ADR-0050）：app 跑真实 viem —— http batch、multicall3 聚合、ERC-20 解码、
 * `hasApprovalGap` 判定全走真代码，只有 JSON-RPC 的应答是伪造的。
 *
 * 认领的方法：`eth_chainId` / `eth_getCode` / `eth_call`（含 multicall3 `aggregate3` 批）。
 * **未认领的方法不静默编造**——记违规、teardown 引爆（同 `hlMock.assertNoMissing()` 的姿势）。
 */

const POLYGON_RPC = /polygon-bor-rpc\.publicnode\.com/;

/** multicall3 —— 全链同址（viem 的 `polygon.contracts.multicall3`）。 */
const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11";

/** ERC-20 / ERC-1155 里我们会被问到的三个只读方法，按 4-byte selector 认。 */
const SELECTOR = {
  balanceOf: "0x70a08231",
  allowance: "0xdd62ed3e",
  isApprovedForAll: "0xe985e9c5",
} as const;

const AGGREGATE3_ABI = [
  {
    name: "aggregate3",
    type: "function",
    stateMutability: "payable",
    inputs: [
      {
        name: "calls",
        type: "tuple[]",
        components: [
          { name: "target", type: "address" },
          { name: "allowFailure", type: "bool" },
          { name: "callData", type: "bytes" },
        ],
      },
    ],
    outputs: [
      {
        name: "returnData",
        type: "tuple[]",
        components: [
          { name: "success", type: "bool" },
          { name: "returnData", type: "bytes" },
        ],
      },
    ],
  },
] as const;

/**
 * 链上事实的场景化配置。**默认 = 可交易基线**（已部署 + 授权齐全 + 有余额），与确定性层
 * 「onboarding-ready 默认」一致（见 e2e/README.md）——各态经 override 注入。
 */
export interface PolymarketChainState {
  /** 代理钱包是否已部署（`eth_getCode` 有无 bytecode）。默认 `true`。 */
  readonly walletDeployed?: boolean;
  /** 四项交易授权是否齐全（ERC-20 allowance = max、ERC-1155 = true）。默认 `true`。 */
  readonly approvalsGranted?: boolean;
  /**
   * 活跃 deposit wallet 的 pUSD 余额，**人类可读单位**（合约 6 decimals，由本模块换算）。默认 `"1000"`。
   *
   * ⚠️ **按地址区分是必须的，不是讲究**：账户解析一次问 5 个地址的余额，若无差别地都回同一个值，
   * 「你在其他 Polymarket 账户里有钱」的提示会被**误触发**（2026-07-21 侦查当场撞到）。
   */
  readonly pusdBalance?: string;
  /** 其余候选账户（wallet 自身 / 旧 deposit 账户等）的余额。默认 `"0"` = 钱都在活跃账户里。 */
  readonly otherAccountsBalance?: string;
}

/**
 * 确定性层活跃 deposit wallet —— 由 `devIdentity.ts` 那把公开 key 确定性派生，故可作常量入库。
 * 余额按它区分（见 `pusdBalance`）。
 */
export const PREDICTION_ACTIVE_WALLET = "0x5f4f45abd6e86c60b3df2a4af103f85256a2ce6d";

export interface PolymarketChainHandle {
  /** 未认领的 RPC 方法（去重）。 */
  readonly unknownMethods: readonly string[];
  assertNoUnknownMethods(): void;
}

/** 32 字节右对齐（uint256 / bool 的 ABI 编码）。 */
function word(value: bigint): string {
  return numberToHex(value, { size: 32 }).slice(2);
}

/** EIP-1167 最小代理的 runtime bytecode 片段——「已部署」只需非 `0x` 即可（reader 只判空）。 */
const PROXY_BYTECODE = "0x363d3d373d3d363d73" + "0".repeat(40) + "5af43d82803e903d91602b57fd5bf3";

export async function installPolymarketChainMock(
  page: Page,
  state: PolymarketChainState = {},
): Promise<PolymarketChainHandle> {
  const walletDeployed = state.walletDeployed ?? true;
  const approvalsGranted = state.approvalsGranted ?? true;
  const activeBalance = parseUnits(state.pusdBalance ?? "1000", 6);
  const otherBalance = parseUnits(state.otherAccountsBalance ?? "0", 6);
  const unknownMethods = new Set<string>();

  /** `balanceOf(address)` 的入参：selector(4B) 之后那个 32B word 的低 20 字节。 */
  function balanceFor(callData: string): bigint {
    const arg = callData.slice(10); // 去掉 "0x" + 4 字节 selector
    const address = `0x${arg.slice(24, 64)}`.toLowerCase();
    return address === PREDICTION_ACTIVE_WALLET ? activeBalance : otherBalance;
  }

  /** 单个 `eth_call` 的返回数据（不含 multicall 外壳）。按 selector 认，不认就记违规。 */
  function answerCall(callData: string): string {
    const selector = callData.slice(0, 10).toLowerCase();
    switch (selector) {
      case SELECTOR.balanceOf:
        return `0x${word(balanceFor(callData))}`;
      case SELECTOR.allowance:
        // 授权齐全 = max uint256（照实测链上真值）；缺授权 = 0。
        return `0x${word(approvalsGranted ? 2n ** 256n - 1n : 0n)}`;
      case SELECTOR.isApprovedForAll:
        return `0x${word(approvalsGranted ? 1n : 0n)}`;
      default:
        unknownMethods.add(`eth_call selector ${selector}`);
        return "0x";
    }
  }

  /** 处理单条 JSON-RPC 请求（批请求由调用方拆开逐条喂进来）。 */
  function handle(req: { id?: unknown; method?: string; params?: unknown[] }): unknown {
    const id = req.id ?? null;
    const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });

    switch (req.method) {
      case "eth_chainId":
        return ok("0x89"); // Polygon mainnet 137

      case "eth_getCode":
        return ok(walletDeployed ? PROXY_BYTECODE : "0x");

      case "eth_call": {
        const call = (req.params?.[0] ?? {}) as { to?: string; data?: string };
        const data = call.data ?? "0x";
        const to = (call.to ?? "").toLowerCase();

        if (to !== MULTICALL3) return ok(answerCall(data));

        // multicall3 `aggregate3`：解出内层调用，逐条应答后按 (bool,bytes)[] 编回去。
        const { args } = decodeFunctionData({ abi: AGGREGATE3_ABI, data: data as `0x${string}` });
        const calls = args[0] as readonly { callData: `0x${string}` }[];
        const results = calls.map((c) => ({
          success: true,
          returnData: answerCall(c.callData) as `0x${string}`,
        }));
        return ok(
          encodeFunctionResult({
            abi: AGGREGATE3_ABI,
            functionName: "aggregate3",
            result: results,
          }),
        );
      }

      default:
        unknownMethods.add(String(req.method));
        return { jsonrpc: "2.0", id, error: { code: -32601, message: "e2e mock: 未认领的方法" } };
    }
  }

  await page.route(POLYGON_RPC, async (route) => {
    const body = route.request().postDataJSON() as unknown;
    // viem 的 `batch: true` 会把同 tick 的调用合成 JSON-RPC 数组。
    const json = Array.isArray(body) ? body.map((r) => handle(r)) : handle(body as never);
    await route.fulfill({ json: json as object });
  });

  return {
    get unknownMethods() {
      return [...unknownMethods];
    },
    assertNoUnknownMethods() {
      if (unknownMethods.size === 0) return;
      throw new Error(
        `链上 mock 遇到未认领的 RPC（${unknownMethods.size} 处）——已回错误而非静默编造，请补上：\n` +
          [...unknownMethods].map((m) => `  · ${m}`).join("\n"),
      );
    },
  };
}
