// 卡片头部「市场身份」= canonical 切市场入口，持仓 / 挂单 / TWAP 三张卡共用（SIGLA-507 起于持仓卡，
// SIGLA-512 上提为共享件，避免每张卡各写一份 a11y 名 / 热区 / 回退分支）。
//
// 纯 presentation：按下只回调，唯一 active-market 写入口 `selectMarket` 由各卡的行装配层接。
// 卡内不判 active coin（同币 no-op 归 activeMarket store 的中央等值 guard）、不清下单草稿
// （跨市场草稿隔离归 SIGLA-491）、不碰 Expo Router（Trade tab 无 coin 路由参数）。
//
// 回调**由本控件把自己的 `coin` 传出去**，不收无参闭包：否则「按钮念的是哪个市场」与
// 「按下选的是哪个市场」由调用方各写一半，第四个消费方就能念 ETH 选 BTC 而类型不报错。
import { Pressable, Text } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { PerpMarket } from "@sigla/perps";
import type { SpotMarket } from "@sigla/spot";

/** 三张卡共用的市场名排版（16px 粗体，对齐设计稿），交互态与回退态必须同款，切换与否不该改变视觉层级。 */
const TITLE_CLASS = "text-title font-bold text-foreground";

export function CardMarketTitle({
  coin,
  market,
  testID,
  onSelectMarket,
  fallbackSuffix = "-USD",
}: {
  /** 本行 canonical coin：既是交出去的选择目标，也是 market 未解析时的回退文案来源。 */
  coin: string;
  /** 已解析的永续或 spot 市场；undefined = 查不到 → 出不可交互回退，绝不把未知 coin 交给 selection。 */
  market: PerpMarket | SpotMarket | undefined;
  testID: string;
  /**
   * 收本控件的 `coin` 作实参——调用方只负责把它交给 canonical 写入口，不自带目标。
   * 缺省 = 只读视角（vault 详情，SIGLA-989）：看的是别人的账户，点市场名不该改自己交易页的 active market。
   */
  onSelectMarket?: ((coin: string) => void) | undefined;
  /**
   * market 未解析时的回退后缀；缺省 `-USD`（永续既有行为）。spot 语境传空串——那是永续专属后缀，
   * spot 母单未解析只回退裸 coin（SIGLA-1222）。
   */
  fallbackSuffix?: string;
}) {
  const { i18n } = useLingui();
  // 未解析市场：保留可辨认的 coin 身份，但不发布可点击入口（也就没有 button role / a11y 名）。
  if (market === undefined) {
    return <Text className={TITLE_CLASS} testID={testID}>{`${coin}${fallbackSuffix}`}</Text>;
  }
  if (onSelectMarket === undefined) {
    return (
      <Text className={TITLE_CLASS} testID={testID}>
        {market.displayName}
      </Text>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={i18n._(
        msg({ message: `Switch to ${ph({ market: market.displayName })}` }),
      )}
      hitSlop={8}
      onPress={() => onSelectMarket(coin)}
      testID={testID}
      className="self-start active:opacity-60"
    >
      <Text className={TITLE_CLASS}>{market.displayName}</Text>
    </Pressable>
  );
}
