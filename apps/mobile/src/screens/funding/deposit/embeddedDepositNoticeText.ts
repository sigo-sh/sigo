/**
 * embedded（静默签名）钱包 USDC 收款地址的警示文案（ADR-0043 B1「显收款地址 → 到账自动桥」）。
 *
 * 页面警示、收款分享卡警示区、分享随图文字三处共用这一份拼装（SIGLA-916）——漏一处就是丢币入口。
 * 警示按我方自动桥的真实前提（只收原生 USDC + 需少量 ETH gas），不跟官方「任意币自动到账」。
 * 文案 msgid 与 web `DepositForm` 逐字一致（占位名 `CURRENT_ASSET` / `chainLabel` 亦同），复用既有译文。
 */
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

import type { FundingRoute } from "@sigla/funds";

import { receiveAddressShareMessage } from "./receiveAddressShareText";

export interface EmbeddedDepositNotice {
  readonly asset: string;
  /** 警示用链全称（如「Arbitrum One」）。 */
  readonly chainLabel: string;
  /** null = 最低额未就绪（CCTP 手续费读中），印占位。 */
  readonly minUsdc: string | null;
  readonly route: FundingRoute;
}

export function embeddedDepositWarningText(
  i18n: I18n,
  { asset, chainLabel, minUsdc: rawMinUsdc, route }: EmbeddedDepositNotice,
): string {
  const CURRENT_ASSET = asset;
  const minUsdc = rawMinUsdc ?? "…";
  if (route.destinationAsset === "USDC2") {
    return i18n._(
      msg({
        message: `This address only accepts USDC2 on ${ph({ chainLabel })}, and requires a small amount of ETH for gas. Minimum deposit is ${ph({ minUsdc })} ${ph({ CURRENT_ASSET })}.`,
      }),
    );
  }
  return i18n._(
    msg({
      message: `This address only accepts native ${ph({ CURRENT_ASSET })} on ${ph({ chainLabel })} (not ${ph({ CURRENT_ASSET })}.e or other chains), and requires a small amount of ETH for gas. Minimum deposit is ${ph({ minUsdc })} ${ph({ CURRENT_ASSET })}.`,
    }),
  );
}

/** embedded 收款分享的随图文字：版式归 `receiveAddressShareMessage`，警示与页面同一份。 */
export function embeddedDepositShareMessage(
  i18n: I18n,
  notice: EmbeddedDepositNotice,
  address: string,
): string {
  return receiveAddressShareMessage(i18n, {
    asset: notice.asset,
    chainLabel: notice.chainLabel,
    address,
    warning: embeddedDepositWarningText(i18n, notice),
  });
}
