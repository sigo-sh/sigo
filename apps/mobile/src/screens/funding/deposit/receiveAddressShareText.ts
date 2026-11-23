/**
 * 收款分享的随图文字（SIGLA-915 起于 Unit，SIGLA-916 上提为各收款场景共用的版式）。
 *
 * 标题行（资产 + 网络）/ 完整地址独占一行（可直接粘贴）/ 空行 / 警示。接收方可能只拿到文字
 * （图没被转发），故文字本身也必须自足；警示正文由场景传入，须与该场景页面警示同源。
 */
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

export interface ReceiveAddressShareMessageInput {
  readonly asset: string;
  readonly chainLabel: string;
  readonly address: string;
  readonly warning: string;
}

export function receiveAddressShareMessage(
  i18n: I18n,
  { asset, chainLabel, address, warning }: ReceiveAddressShareMessageInput,
): string {
  const title = i18n._(
    msg({
      message: `Deposit ${ph({ asset })} on the ${ph({ chainLabel })} network to this address:`,
    }),
  );
  const important = i18n._(msg`Important:`);
  return [title, address, "", `${important} ${warning}`].join("\n");
}
