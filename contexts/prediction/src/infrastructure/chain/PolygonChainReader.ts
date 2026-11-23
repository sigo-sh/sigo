/**
 * PolygonChainReader — `PolymarketChainReader` 的生产实现：Polygon mainnet(137) 公共 RPC 只读。
 *
 * 只读不签名，与写路径（钱包自己的 provider）完全分离——照 `contexts/funds` 的
 * `UsdcBalanceReader` / `NativeBalanceReader` 既有做法（ADR-0066 决策 3）。
 *
 * `batch: true`：一次账户解析要问 5 个地址 × 2 个事实；viem 的 http batch 把同一 tick 内的
 * `eth_getCode` 合成**一个** JSON-RPC 批请求，`balanceOf` 则走 multicall3 合成**一次** `eth_call`
 * ⇒ 整个解析 ≈ 2 个来回，公共 RPC 扛得住。
 *
 * React-free（infrastructure 层铁律）。
 */
import { createPublicClient, erc20Abi, http, type PublicClient } from "viem";
import { polygon } from "viem/chains";

import type { Address } from "@sigla/shared-kernel";

import type { PolymarketChainReader } from "../../application/PolymarketChainReader";
import { hasApprovalGap } from "../../domain/calculators/account/approvalGap";

/**
 * pUSD（`Polymarket USD`）合约。ERC-20 / **6 decimals** / 1:1 backed by USDC.e。
 * 判官 = [resources/contracts](https://docs.polymarket.com/resources/contracts.md)（实测有代码、
 * `symbol()` = `pUSD`、`decimals()` = 6）。
 *
 * 🔴 **不是 USDC，也不是 USDC.e**（`0x2791Bca1…`）。三者是**三个不同合约**：
 * - 拿 USDC 去量 pUSD 账户恒得 0 —— ADR-0065 据此误判并砍掉了 Cash 卡（findings §3.3）；
 * - bridge 的 `/status` 终点是 **USDC.e**，pUSD 那步不在它里头（findings §9.5）⇒ 到账判据只能读这个合约。
 */
export const PUSD_ADDRESS: Address = "0xC011a7E12a19f7B1f670d46F03B03f3342E82DFB";

/** Polymarket 只在 Polygon mainnet 上（bridge 不认 Amoy/80002，findings §6）⇒ 网络是常量不是配置。 */
const DEFAULT_RPC_URL = "https://polygon-bor-rpc.publicnode.com";

/**
 * 交易授权检查涉及的合约。**不从 beta SDK 的 `production.contracts` 取**：那个包被
 * beta SDK ban 探针限制在 `infrastructure/secure-client`，且它是 dynamic-import-only
 * （不进主 chunk）——读路径把它拖进来会同时破这两条。照本文件 `PUSD_ADDRESS` 的既有做法写常量 + 注明出处。
 *
 * 出处 = SDK `production.contracts`（v1.x）**并经链上实测复核**：对一个 `setupTradingApprovals()`
 * 成功的钱包，这四项恒为已授权（ERC-20 = max、ERC-1155 = true）。
 */
const CTF_ADDRESS: Address = "0x4D97DCd97eC945f40cF65F87097ACe5EA0476045";
const STANDARD_EXCHANGE: Address = "0xE111180000d2663C0091e4f400237545B87B996B";
const NEG_RISK_EXCHANGE: Address = "0xe2222d279d744050d28e00520010520000310F59";

const ERC1155_APPROVAL_ABI = [
  {
    name: "isApprovedForAll",
    type: "function",
    stateMutability: "view",
    inputs: [
      { name: "account", type: "address" },
      { name: "operator", type: "address" },
    ],
    outputs: [{ type: "bool" }],
  },
] as const;

export interface PolygonChainReaderOptions {
  /** 覆盖公共 RPC（部署环境若有自备节点）。 */
  readonly rpcUrl?: string;
}

export function createPolygonChainReader(
  options: PolygonChainReaderOptions = {},
): PolymarketChainReader {
  const client: PublicClient = createPublicClient({
    chain: polygon,
    transport: http(options.rpcUrl ?? DEFAULT_RPC_URL, { batch: true }),
  });

  return {
    async areDeployed(addresses) {
      return Promise.all(
        addresses.map(async (address) => {
          const code = await client.getCode({ address });
          // viem 对无代码地址返回 undefined；`"0x"` 是部分 RPC 的等价写法，两者都算未部署。
          return code !== undefined && code !== "0x";
        }),
      );
    },

    async readPusdBalances(addresses) {
      const results = await client.multicall({
        contracts: addresses.map((address) => ({
          address: PUSD_ADDRESS,
          abi: erc20Abi,
          functionName: "balanceOf" as const,
          args: [address] as const,
        })),
        // 单个地址读失败不该让整组炸（`allowFailure` 默认即 true，此处显式写出以示这是有意的）。
        allowFailure: true,
      });
      return results.map((result) => (result.status === "success" ? result.result : 0n));
    },

    async hasMissingTradingApprovals(wallet) {
      // 只查**我们这条下单路径**真正需要的四项（两个 exchange × 抵押品 allowance + CTF 授权）。
      // 刻意**不镜像 SDK 的全集**（它还批了若干 adapter/router）：镜像一份就要跟着它漂，正是
      // ADR-0067 决策 4 拒绝的那种债。查得少但查得准——真有 SDK 新增 spender 而我们没查到，
      // 兜底仍是 CLOB 拒单时的报错。
      const results = await client.multicall({
        contracts: [
          {
            address: PUSD_ADDRESS,
            abi: erc20Abi,
            functionName: "allowance" as const,
            args: [wallet, STANDARD_EXCHANGE] as const,
          },
          {
            address: PUSD_ADDRESS,
            abi: erc20Abi,
            functionName: "allowance" as const,
            args: [wallet, NEG_RISK_EXCHANGE] as const,
          },
          {
            address: CTF_ADDRESS,
            abi: ERC1155_APPROVAL_ABI,
            functionName: "isApprovedForAll" as const,
            args: [wallet, STANDARD_EXCHANGE] as const,
          },
          {
            address: CTF_ADDRESS,
            abi: ERC1155_APPROVAL_ABI,
            functionName: "isApprovedForAll" as const,
            args: [wallet, NEG_RISK_EXCHANGE] as const,
          },
        ],
        allowFailure: true,
      });

      // 判据（任一缺即缺口 / 读失败保守当不缺）是业务规则，收在 domain，这里只做形状映射。
      return hasApprovalGap(
        results.map((result) => ({
          ok: result.status === "success",
          approved:
            result.status === "success" &&
            (typeof result.result === "boolean" ? result.result : result.result > 0n),
        })),
      );
    },
  };
}
