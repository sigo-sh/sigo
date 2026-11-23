/**
 * Unit 收款安全须知的壳文案（SIGLA-914 读模型 `UnitDepositSafetyNotice` → mobile i18n）。
 *
 * 地址卡红框、收款分享卡警示区、分享随图文字三处共用这一份拼装（SIGLA-915）——同一组上下文
 * 不能在三处各写一遍，漏一处就是丢币入口（ADR-0145 Addendum：导出必须携带资产 / 链 / 最小额）。
 */
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

import type { UnitDepositAssetRisk, UnitDepositSafetyNotice } from "@sigla/funds";

import { receiveAddressShareMessage } from "./receiveAddressShareText";

/**
 * 官方红框模板逐字；资产专属句由 `@sigla/funds` 的风险标记决定（SIGLA-914），壳只管文案。
 * 缺失的 minimum 与 summary 行同一占位。
 */
export function unitDepositWarningText(i18n: I18n, notice: UnitDepositSafetyNotice): string {
  const minimum = notice.minimum ?? "…";
  const asset = notice.asset;
  const chainLabel = notice.chain.label;
  const base = i18n._(
    msg({
      message: `There is a minimum deposit of ${ph({ minimum })} ${ph({ asset })}. This address can only receive ${ph({ asset })} on the ${ph({ chainLabel })} network.`,
    }),
  );
  const assetSpecific = notice.assetRisks.map((risk) => unitDepositAssetRiskText(i18n, risk));
  const lossWarning = i18n._(
    msg({
      message: `Deposits below ${ph({ minimum })} ${ph({ asset })} will result in a loss of funds.`,
    }),
  );
  return [base, ...assetSpecific, lossWarning].join(" ");
}

function unitDepositAssetRiskText(i18n: I18n, risk: UnitDepositAssetRisk): string {
  switch (risk) {
    case "eth-l2-or-non-eth-asset-lost":
      return i18n._(
        msg({
          message: `ETH sent from L2s (e.g. Arbitrum, Base, Optimism) will be lost. Any other asset (e.g., USDC, USDT) sent from Ethereum will be lost.`,
        }),
      );
    case "eth-credited-as-spot-not-perp-margin":
      return i18n._(
        msg({
          message: `ETH is credited as UETH, a spot asset that can't be used as perps margin directly. Sell it for USDC on the spot market first to trade perps.`,
        }),
      );
  }
}

/** Unit 收款分享的随图文字：版式归 `receiveAddressShareMessage`，警示与地址卡 / 分享卡同一份。 */
export function unitDepositShareMessage(
  i18n: I18n,
  notice: UnitDepositSafetyNotice,
  address: string,
): string {
  return receiveAddressShareMessage(i18n, {
    asset: notice.asset,
    chainLabel: notice.chain.label,
    address,
    warning: unitDepositWarningText(i18n, notice),
  });
}
