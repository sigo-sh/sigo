// 只读价格读数（SIGLA-544 首版）——**刻意不是按钮**。
//
// 设计稿这两格是 `PredBuyBtn`（点了进下单票据）。本票的范围只到「列表 + 详情只读」，下单是签名活路径、
// 需独立 testnet QA 才能上生产（根 AGENTS.md「现状约束」）⇒ 与其渲一个通向死胡同的活 CTA
// （SIGLA-504 的教训），不如此刻就把它渲成读数：形状照稿（左标签 / 右美分、涨跌语义色），
// 但**无 onPress、无 accessibilityRole=button**，用户不会误以为点得动。写路径落地时换回 Pressable。
import { Text, View } from "react-native";

import { capsuleShape } from "../../ui";

interface PriceReadoutProps {
  /** 侧的展示名（`Yes` / `No` / `Up` / 队名…）——文案归壳，由调用方给。 */
  label: string;
  /** 已格式化的价（`62¢`）。 */
  price: string;
  /**
   * `yes`/`no` 是二元结果，恒定不随冷暖轴翻转；`up`/`down` 是真实价格方向，跟随冷暖轴
   * （ADR-0139 §10 / SIGLA-804）。调用方按 `isYesNo` 选族，**不按 label 猜**。
   */
  side: "yes" | "no" | "up" | "down" | "neutral";
  /** 大档（头条横幅 / 二元卡主格）；缺省小档（多候选行）。 */
  big?: boolean;
  testID?: string;
}

const SIDE_BG: Record<PriceReadoutProps["side"], string> = {
  yes: "bg-outcome-yes/15",
  no: "bg-outcome-no/15",
  up: "bg-long-wash",
  down: "bg-short-wash",
  neutral: "bg-fill-2",
};
const SIDE_TEXT: Record<PriceReadoutProps["side"], string> = {
  yes: "text-outcome-yes",
  no: "text-outcome-no",
  up: "text-long",
  down: "text-short",
  neutral: "text-foreground",
};

// 两档高度 42 / 34：胶囊，高度与圆角同源（capsuleShape，ADR-0203）。
const BIG_SHAPE = capsuleShape(42);
const SMALL_SHAPE = capsuleShape(34);

export function PriceReadout({ label, price, side, big, testID }: PriceReadoutProps) {
  return (
    <View
      testID={testID}
      className={`min-w-0 flex-1 flex-row items-center justify-center gap-1.5 px-2.5 ${SIDE_BG[side]}`}
      style={big ? BIG_SHAPE : SMALL_SHAPE}
    >
      <Text
        className={`font-bold ${SIDE_TEXT[side]} ${big ? "text-body" : "text-label"}`}
        numberOfLines={1}
      >
        {label}
      </Text>
      <Text
        className={`font-bold tabular-nums ${SIDE_TEXT[side]} ${big ? "text-body" : "text-label"}`}
      >
        {price}
      </Text>
    </View>
  );
}
