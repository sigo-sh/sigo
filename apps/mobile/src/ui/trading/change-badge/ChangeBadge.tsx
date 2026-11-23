// 交易件 · 涨跌幅徽标（SIGLA-1599，ADR-0185）—— 行情列表行尾的 24h 涨跌，涨跌淡底 + 同色等宽粗体。
// 对照设计稿 ui.jsx `ChgBadge`。mobile 当前只有首页行情预览用它（Markets 列表照 mobile 版式印着色文字、不套底）。
// 定 min 宽让一列徽标右缘与宽度对齐。
//
// 判据：只有着色的涨跌文字（行情头、持仓行、账户区间盈亏）⇒ 带符号文字，不套底；
// 状态 / 分类标签 ⇒ `Tag`。
import { Text } from "react-native";

/** 方向色（ADR-0185 tone 轴子集）：`neutral` = 无涨跌 / 数据未到。 */
export type ChangeBadgeTone = "long" | "short" | "neutral";

const TONE_STYLE: Record<ChangeBadgeTone, string> = {
  long: "bg-long-wash text-long",
  short: "bg-short-wash text-short",
  neutral: "bg-fill-2 text-muted-foreground",
};

interface ChangeBadgeProps {
  readonly tone: ChangeBadgeTone;
  /** 已格式化的涨跌幅（`+2.31%`），未知时传占位 `—`。 */
  readonly text: string;
  readonly testID?: string;
}

export function ChangeBadge({ tone, text, testID }: ChangeBadgeProps) {
  return (
    <Text
      testID={testID}
      numberOfLines={1}
      className={`min-w-[74px] rounded-sm px-2 py-1 text-right font-mono-bold text-label ${TONE_STYLE[tone]}`}
    >
      {text}
    </Text>
  );
}
