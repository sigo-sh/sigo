// 状态族 · 状态面板（SIGLA-1595）—— 列表 / 区块「没有行可画」时占住内容位的那块居中文字：
// 空态、文案式加载、读失败 + 重试共用一个版式；`fill` 撑满父容器给整屏级的同类（如 Vault 详情读失败）。
//
// 判据：失败需要强调「这不是空」（审计 / 账户数据）且有图标 + 提示语 ⇒ `ErrorCard`；
// 行还在、只是部分没刷上 ⇒ `DegradedNotice`；版式确定的加载 ⇒ `SkeletonList` / `Skeleton`。
import { Text, View } from "react-native";

import { RetryRow } from "../retry-row/RetryRow";

type StatePanelSize = "md" | "sm";
type StatePanelTone = "neutral" | "short";

interface StatePanelProps {
  /** 落在根节点；重试按钮派生 `${testID}-retry`。 */
  readonly testID: string;
  readonly message: string;
  /** 可选标题（粗体，压在说明句上面）——整屏级状态才用。 */
  readonly title?: string;
  /** 说明句的语义色：`short` 给失败句（红），默认中性灰。 */
  readonly tone?: StatePanelTone;
  /** `md` = 列表空态位（默认）；`sm` = 区块内的紧凑位（字号与留白各降一档）。 */
  readonly size?: StatePanelSize;
  /** 撑满父容器并垂直居中（整屏级状态）；不画底色，底面归父容器。 */
  readonly fill?: boolean;
  /** 传入即带重试；失败态必须给出路。 */
  readonly onRetry?: () => void;
  readonly isRetrying?: boolean;
  /** 重试的具名读屏名，见 `RetryRow`。 */
  readonly retryLabel?: string;
}

const SIZE_FRAME: Record<StatePanelSize, string> = {
  md: "gap-3 px-gutter py-10",
  sm: "gap-2 px-gutter py-6",
};
const SIZE_MESSAGE: Record<StatePanelSize, string> = {
  md: "text-body",
  sm: "text-label",
};
const TONE_MESSAGE: Record<StatePanelTone, string> = {
  neutral: "text-muted-foreground",
  short: "text-short",
};

export function StatePanel({
  testID,
  message,
  title,
  tone = "neutral",
  size = "md",
  fill = false,
  onRetry,
  isRetrying,
  retryLabel,
}: StatePanelProps) {
  // 失败（可重试或红字）要被读屏主动播报（iOS 认 alert 角色、Android 认 live region）；纯空态 / 加载文案不打断。
  const alerting = onRetry !== undefined || tone === "short";
  return (
    <View
      testID={testID}
      className={`items-center ${fill ? "flex-1 justify-center gap-3 px-8 py-16" : SIZE_FRAME[size]}`}
    >
      {title === undefined ? null : (
        <Text
          accessibilityRole={alerting ? "alert" : undefined}
          accessibilityLiveRegion={alerting ? "assertive" : undefined}
          className="text-center text-title font-bold text-foreground"
        >
          {title}
        </Text>
      )}
      <Text
        accessibilityRole={alerting && title === undefined ? "alert" : undefined}
        accessibilityLiveRegion={alerting && title === undefined ? "assertive" : undefined}
        className={`font-normal text-center ${SIZE_MESSAGE[size]} ${TONE_MESSAGE[tone]}`}
      >
        {message}
      </Text>
      {onRetry === undefined ? null : (
        <RetryRow
          testID={`${testID}-retry`}
          onRetry={onRetry}
          isRetrying={isRetrying}
          accessibilityLabel={retryLabel}
        />
      )}
    </View>
  );
}
