// 部署页 Fills 段的一行（SIGLA-1884；SIGLA-2053 补实盘回执的结算标记，稿 `mobile-deployment` 的 fills）：方向 · 开平、成交方式、
// 时间；数量 @ 价、名义；两项手续费。实盘回执成交带 `settlement`：IOC 只成交了一部分标「Partial fill」、写「成交量 of 下单量」；
// 手续费还没对上 HL 实收标「Est.」（对上之后由服务端换成实收）。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { formatDateTime, formatOfficialQuote, withThousands } from "@sigla/shared-kernel";
import type { Fill, FillSettlement } from "@sigla/strategy";

import { Tag, toneClass, type SignedTone } from "../../../ui";

/** 买卖方向的配色（买 = 涨色、卖 = 跌色）。 */
const SIDE_TONE: Readonly<Record<Fill["side"], SignedTone>> = { buy: "long", sell: "short" };

const FILL_TRIGGER = {
  market: msg`Market`,
  limit: msg`Limit`,
  stop: msg`Stop`,
  take_profit: msg`Take profit`,
  trailing_stop: msg`Trailing stop`,
  liquidation: msg`Liquidation`,
  manual: msg({ message: "Manual", context: "fill-source" }),
} as const;

export function FillRow({
  fill,
  settlement,
  coin,
  last,
}: {
  readonly fill: Fill;
  /** 实盘回执成交的结算信息；交易所触发的成交、模拟成交没有。 */
  readonly settlement?: FillSettlement | undefined;
  readonly coin: string;
  readonly last: boolean;
}) {
  const { t, i18n } = useLingui();
  const requested = settlement?.requestedSize ?? null;
  const size =
    requested === null
      ? withThousands(fill.size)
      : i18n._(
          msg({
            message: `${ph({ filled: withThousands(fill.size) })} of ${ph({ ordered: withThousands(requested) })}`,
          }),
        );
  return (
    <View className={`gap-[3px] px-[14px] py-[10px] ${last ? "" : "border-b border-hair"}`}>
      <View className="flex-row items-center gap-[6px]">
        <Text className={`text-body font-semibold ${toneClass(SIDE_TONE[fill.side])}`}>
          {`${fill.side === "buy" ? t`Buy` : t`Sell`} · ${fill.action === "open" ? t({ message: "Open", context: "position-action" }) : t({ message: "Close", context: "position-action" })}`}
        </Text>
        <Tag>{i18n._(FILL_TRIGGER[fill.trigger === "breakout" ? "stop" : fill.trigger])}</Tag>
        {requested === null ? null : <Tag tone="warning">{t`Partial fill`}</Tag>}
        <Text className="flex-1 text-right text-label text-text-3">
          {formatDateTime(fill.time, i18n.locale)}
        </Text>
      </View>
      <View className="flex-row justify-between gap-[8px]">
        <Text className="font-mono text-label text-foreground">
          {`${size} ${coin} @ ${formatOfficialQuote(fill.price)}`}
        </Text>
        <Text className="font-mono text-label text-muted-foreground">
          {formatOfficialQuote(fill.notional)}
        </Text>
      </View>
      <View className="flex-row items-center gap-[6px]">
        <Text className="text-label text-text-3">
          {i18n._(
            msg({
              message: `Hyperliquid fee ${ph({ hl: formatOfficialQuote(fill.hlFee) })} · Builder fee ${ph({ builder: formatOfficialQuote(fill.builderFee) })}`,
            }),
          )}
        </Text>
        {settlement?.provisional === true ? <Tag>{t`Est.`}</Tag> : null}
      </View>
    </View>
  );
}
