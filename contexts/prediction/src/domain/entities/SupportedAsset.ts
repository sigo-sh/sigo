/**
 * SupportedAsset — bridge 支持的一条链上的一个可充值资产（`GET /supported-assets` 的一行）。
 * 见 CONTEXT.md §Supported Asset。
 *
 * 🔴 **零硬编码**（ADR-0066 决策 5）：链清单 / 资产表 / 最小充值额**全部实时拉**——文档在这些
 * 「可枚举的事实」上**系统性落后于实现**（findings §7 实测复验，2026-07-17）：
 * | 文档说 | 实际 |
 * |---|---|
 * | 15 条链，含 Abstract/Ethereal/Katana/Lighter | **13 条**，那四条不在；实际有的 **Ink / Robinhood** 文档没列 |
 * | Ethereum 最小 $7 | **$5** |
 * | Bitcoin / Tron 最小 $9 | **$7** |
 * 官方自己也写「Always call `/supported-assets` for the current list before initiating a deposit」。
 *
 * ⚠️ **`chainId` 恒为字符串、永不转 number**：Solana 是 `1151111081099710`、Bitcoin 是伪 id
 * `8253038` —— 它们不是 EVM chainId，转 number 既无意义又有精度风险。
 *
 * React-free（domain 层铁律）。
 */
import type BigNumber from "bignumber.js";

import { safeBN, type NumericInput } from "@sigla/shared-kernel";

import type { BridgeChainFamily } from "./BridgeAddress";

export interface SupportedAssetFields {
  /** 链 id（**字符串**，见文件头）。 */
  readonly chainId: string;
  readonly chainName: string;
  readonly symbol: string;
  readonly tokenName: string;
  /** 该链上的代币地址（**格式随链而异**：EVM 是 0x…、Solana 是 base58、Tron 是 T…）。 */
  readonly tokenAddress: string;
  readonly decimals: number;
  /** 该链的最小充值额（USD）。 */
  readonly minCheckoutUsd: NumericInput;
}

export class SupportedAsset {
  readonly chainId: string;
  readonly chainName: string;
  readonly symbol: string;
  readonly tokenName: string;
  readonly tokenAddress: string;
  readonly decimals: number;
  /** 最小充值额（USD，BigNumber）。低于它的转账不会被处理 ⇒ 必须显示给用户。 */
  readonly minCheckoutUsd: BigNumber;

  constructor(fields: SupportedAssetFields) {
    this.chainId = fields.chainId;
    this.chainName = fields.chainName;
    this.symbol = fields.symbol;
    this.tokenName = fields.tokenName;
    this.tokenAddress = fields.tokenAddress;
    this.decimals = fields.decimals;
    this.minCheckoutUsd = safeBN(fields.minCheckoutUsd);
  }
}

/**
 * 🔴 **非-EVM 链 → 地址族的映射。这张表错一个字 = 用户把钱打进虚空。**
 *
 * **为什么必须是本地表、不能从响应推**：`/supported-assets` **不告诉我们某条链该用哪个地址族**，
 * 而代币地址格式**不可用作判据**——实测 Solana 的 SOL 与 Bitcoin 的 BTC **都**用 EVM 哨兵地址
 * `0xEeee…EEeE` 表示原生币（2026-07-17 实测）。
 *
 * ⚠️ **未知链默认落 `evm`**，这是**有意的**权衡，成立的前提是：**一条新的非-EVM 链必然需要一个新的
 * 地址族**（Sui 的钱不可能打进一个 EVM 地址），而新地址族会在 `POST /deposit` 的响应里冒出一个我们
 * 不认识的 key ⇒ **那才是真正的信号**，由 `scripts/polymarket-constant-drift.mjs` 探针盯着报警。
 * 新的 **EVM** 链（Ink / Robinhood 就是这么无声出现的）落 `evm` 恰好正确 ⇒ 默认 evm 对常见情况是对的、
 * 对危险情况有探针兜底。**改这里之前先读探针的注释。**
 */
const FAMILY_BY_NON_EVM_CHAIN_ID: Readonly<Record<string, BridgeChainFamily>> = {
  "1151111081099710": "svm",
  "728126428": "tron",
  "8253038": "btc",
};

/** 该链的充值该往哪个地址族打。 */
export function bridgeFamilyOfChain(chainId: string): BridgeChainFamily {
  return FAMILY_BY_NON_EVM_CHAIN_ID[chainId] ?? "evm";
}

/** 一条链 + 它的全部可充值资产（UI 分组用：220 行不能一次糊给用户）。 */
export interface SupportedChain {
  readonly chainId: string;
  readonly chainName: string;
  readonly family: BridgeChainFamily;
  /** 该链的最小充值额（同链各资产实测同值；取首个）。 */
  readonly minCheckoutUsd: BigNumber;
  readonly assets: readonly SupportedAsset[];
}

/**
 * 把扁平的资产行按链分组（**保持 API 给的顺序**——不自作主张排序：官方把 Ethereum 放第一位，
 * 那大概率是有意的，我们没有更好的依据）。
 */
export function groupAssetsByChain(assets: readonly SupportedAsset[]): readonly SupportedChain[] {
  const byChain = new Map<string, SupportedAsset[]>();
  for (const asset of assets) {
    const existing = byChain.get(asset.chainId);
    if (existing) existing.push(asset);
    else byChain.set(asset.chainId, [asset]);
  }

  return [...byChain.entries()].map(([chainId, chainAssets]) => {
    const first = chainAssets[0] as SupportedAsset;
    return {
      chainId,
      chainName: first.chainName,
      family: bridgeFamilyOfChain(chainId),
      minCheckoutUsd: first.minCheckoutUsd,
      assets: chainAssets,
    };
  });
}
