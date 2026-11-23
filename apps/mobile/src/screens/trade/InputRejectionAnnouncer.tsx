// 键入期闸被触发时的**唯一**反馈出口（ADR-0140 决策 3）——零尺寸播报节点。
//
// 拒绝时零可见反馈：不变色、不弹文案、不占版面。读屏用户仍靠这里拿到 WCAG 3.3.1 的错误识别。
// 住区块根是因为 `OrderNumField`（触发价 / Scale / TWAP / TP-SL 腿）与 `TicketPriceField`
// （限价框）两件都消费它——`no-sibling-face-import` 下共享件只能上提到最近共同祖先。
import { Text } from "react-native";
import { useLingui } from "@lingui/react/macro";

/** 逼播报文本内容变化的不可见占位——连续两次拒绝时 Android live region 才会再报一遍。 */
const ZERO_WIDTH_SPACE = String.fromCharCode(8203);

export function InputRejectionAnnouncer({ seq }: { readonly seq: number }) {
  const { t } = useLingui();
  return (
    <Text
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      className="absolute h-0 w-0 overflow-hidden"
    >
      {seq === 0 ? "" : `${t`Value not accepted`}${ZERO_WIDTH_SPACE.repeat(seq % 2)}`}
    </Text>
  );
}
