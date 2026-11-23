// embedded 钱包 USDC 收款分享 sheet（SIGLA-916）——由 embedded 充值面底部「Share address」
// 由该面自持的 sheet 呈现（ADR-0233）；只把 B1 场景的卡面文案与随图文字拼好，
// 卡面 / 导出按钮归通用 `ReceiveAddressShareSheet`。警示与页面同源（`embeddedDepositNoticeText`）。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  embeddedDepositShareMessage,
  embeddedDepositWarningText,
  type EmbeddedDepositNotice,
} from "./embeddedDepositNoticeText";
import { ReceiveAddressShareSheet } from "./ReceiveAddressShareSheet";

export interface EmbeddedDepositShareSheetProps {
  readonly notice: EmbeddedDepositNotice;
  readonly address: string;
}

export function EmbeddedDepositShareSheet({ notice, address }: EmbeddedDepositShareSheetProps) {
  const { t, i18n } = useLingui();
  const asset = notice.asset;
  const chainLabel = notice.chainLabel;

  return (
    // USDC 不是 perp coin，不传 identity：Coin 回落到品牌色头像。
    // 无第三方服务方——到账自动桥是我方签的 HL bridge，页脚只印 SIGLA。
    <ReceiveAddressShareSheet
      asset={asset}
      title={i18n._(msg({ message: `Deposit ${ph({ asset })} · ${ph({ chainLabel })} network` }))}
      address={address}
      warningTitle={t`Important:`}
      warning={embeddedDepositWarningText(i18n, notice)}
      providerNote={null}
      message={embeddedDepositShareMessage(i18n, notice, address)}
    />
  );
}
