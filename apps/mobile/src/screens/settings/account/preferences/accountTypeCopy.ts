// Account Type 展示文案的 trade 域单点（SIGLA-503）：下单配置行的 pill 与 Account Type sheet 共用，
// 杜绝「pill 说 Portfolio、sheet 说别的」这类文案分叉。
//
// 只暴露 HL 当前支持的三种产品模式；legacy `default` / `dexAbstraction` 由内核的
// `accountTypeFromAbstraction` 坍缩成 Manual，本层不认识那两个读态。
//
// 三个短标签带 `account-type` msgctxt：mobile 底部导航已有另一个 `Portfolio`（页面名），
// 同一英文两处不同义必须分 msgid，否则两处共享同一条译文（ADR-0012 + SIGLA-530）。
import { useLingui } from "@lingui/react/macro";

import type { AccountType } from "@sigla/account";

export interface AccountTypeCopy {
  /** pill 上的短标签。 */
  readonly labels: Record<AccountType, string>;
  /** sheet 选项标题（含官方的推荐提示）。 */
  readonly optionLabels: Record<AccountType, string>;
  /** sheet 选项说明——口径逐字取自 web AccountTypeDialog，两壳同一份 msgid。 */
  readonly descriptions: Record<AccountType, string>;
}

export function useAccountTypeCopy(): AccountTypeCopy {
  const { t } = useLingui();
  return {
    labels: {
      unified: t({ message: "Unified", context: "account-type" }),
      portfolioMargin: t({ message: "Portfolio", context: "account-type" }),
      manual: t({ message: "Manual", context: "account-type" }),
    },
    optionLabels: {
      unified: t`Unified Account (Recommended)`,
      portfolioMargin: t`Portfolio Margin`,
      manual: t({ message: "Manual", context: "account-type" }),
    },
    descriptions: {
      unified: t`The default account setting where each collateral asset has a separate balance. Perps can only use the settlement asset as collateral, and margining is only shared across cross margin assets with the same collateral asset.`,
      portfolioMargin: t`For advanced users who want greater flexibility and capital efficiency. All trading is unified across spot and perps. Eligible collateral assets such as HYPE and BTC can be used directly as collateral for perp positions without converting to the settlement asset. Collateral assets earn or pay interest depending on whether they are at rest or actively borrowed to open positions.`,
      manual: t`Only recommended for automated traders. All DEXs have separate balances and cross margin applies separately within each DEX.`,
    },
  };
}
