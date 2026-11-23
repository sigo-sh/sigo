// Unit 收款分享 sheet（SIGLA-915）——由 Unit 充值页底部「Share address」
// 由该面自持的 sheet 呈现（ADR-0233）；只把 Unit 场景的卡面文案与随图文字拼好，
// 卡面 / 导出按钮归通用 `ReceiveAddressShareSheet`（SIGLA-916）。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { FundingCapability } from "@sigla/funds";
import { unitDepositSafetyNotice } from "@sigla/funds/shell";

import { currentPerpAssetLogoIdentity } from "../../../platform/asset-branding/identity";
import { ReceiveAddressShareSheet } from "./ReceiveAddressShareSheet";
import { unitDepositShareMessage, unitDepositWarningText } from "./unitDepositNoticeText";

export interface UnitDepositShareSheetProps {
  readonly capability: FundingCapability;
  readonly address: string;
}

export function UnitDepositShareSheet({ capability, address }: UnitDepositShareSheetProps) {
  const { t, i18n } = useLingui();
  const notice = unitDepositSafetyNotice(capability);
  const asset = notice.asset;
  const chainLabel = notice.chain.label;

  return (
    <ReceiveAddressShareSheet
      asset={asset}
      // Unit 资产的用户可见符号与 HL perp coin 同名（BTC / ETH / SOL…）；manifest 未收录时
      // Coin 自己回落生成头像，不按 sym 猜 logo。
      assetIdentity={currentPerpAssetLogoIdentity(asset)}
      title={i18n._(msg({ message: `Deposit ${ph({ asset })} · ${ph({ chainLabel })} network` }))}
      address={address}
      warningTitle={t`Important:`}
      warning={unitDepositWarningText(i18n, notice)}
      providerNote={t`via Unit`}
      message={unitDepositShareMessage(i18n, notice, address)}
    />
  );
}
