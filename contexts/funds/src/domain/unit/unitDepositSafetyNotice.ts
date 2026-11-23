/**
 * UnitDepositSafetyNotice — Unit 收款安全须知的结构化读模型（SIGLA-914）。
 *
 * 收款地址只在「某链上的某资产、不低于最小额」这组上下文里才安全；地址一旦被展示或对外导出
 * （分享 / 存图），这组上下文必须随行（ADR-0145 Addendum 2026-09-29）。本读模型只发布数据与风险标记，
 * 不含 i18n 文案——两壳按各自 i18n 渲染官方红框模板（`.scratch/multi-asset-funding/FINDINGS.md`）。
 */
import type { FundingCapability, FundingChain } from "../funding-capability/FundingCapability";

/**
 * 资产专属风险标记。当日官方弹窗只观测到 ETH 一条专属句（L2 转入的 ETH / 自 Ethereum 转入的
 * 其他资产均丢失），其余资产不杜撰。
 *
 * `eth-credited-as-spot-not-perp-margin`（SIGLA-961，非官方句）：ETH 到账为现货 UETH，任何账户模式下
 * 都不能直接作永续保证金——standard 模式 perp/spot 余额分离、只有抵押币能进 perp DEX；unified 账户
 * 余额只为同资产计价的仓位作保证金；Portfolio Margin 抵押资产仅 HYPE / BTC / USDC / USDT。
 * BTC 在 Portfolio Margin 下可作抵押，故此句只给 ETH，不推广到其他 Unit 资产。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/trading/account-abstraction-modes
 * https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-margin
 */
export type UnitDepositAssetRisk =
  "eth-l2-or-non-eth-asset-lost" | "eth-credited-as-spot-not-perp-margin";

export interface UnitDepositSafetyNotice {
  /** 用户可见资产符号（非 vendor 路径段）。 */
  readonly asset: string;
  /** 唯一可转入的源链。 */
  readonly chain: FundingChain;
  /** 资产计价最小额（十进制字符串）；低于它即丢币。缺失为 null，占位由壳决定。 */
  readonly minimum: string | null;
  readonly assetRisks: readonly UnitDepositAssetRisk[];
}

export function unitDepositSafetyNotice(capability: FundingCapability): UnitDepositSafetyNotice {
  return {
    asset: capability.asset,
    chain: capability.chain,
    minimum: capability.minimum,
    assetRisks:
      capability.asset === "ETH"
        ? ["eth-l2-or-non-eth-asset-lost", "eth-credited-as-spot-not-perp-margin"]
        : [],
  };
}
