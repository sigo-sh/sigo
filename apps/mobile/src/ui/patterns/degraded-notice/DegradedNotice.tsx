// 状态族 · 降级提示（SIGLA-1595）—— 一行「图标 + 说明 + 重试」：内容（或其余部分）照常在场，
// 只是明确说清有一部分没刷上 / 暂不可用。旧行留在原地，不被失败态顶掉。
//
// 判据：整块没有任何可展示的内容 ⇒ `ErrorCard` / `StatePanel`；这里只管「有东西、但不全或不新」。
import { Text, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Icon } from "../../primitives/icon/Icon";
import { RetryRow } from "../retry-row/RetryRow";

interface DegradedNoticeProps {
  /** 落在根节点；重试按钮派生 `${testID}-retry`。 */
  readonly testID: string;
  readonly message: string;
  /** 传入即带重试；非瞬时的不可用（重试不会改变结果）就别传。 */
  readonly onRetry?: () => void;
  readonly isRetrying?: boolean;
  /** 重试的具名读屏名，见 `RetryRow`。 */
  readonly retryLabel?: string;
  /** 只收布局类（外边距 / 宽度），不覆盖颜色与内边距。 */
  readonly className?: string;
}

export function DegradedNotice({
  testID,
  message,
  onRetry,
  isRetrying,
  retryLabel,
  className,
}: DegradedNoticeProps) {
  const colors = useThemeColors();
  return (
    <View
      testID={testID}
      className={`flex-row items-center gap-2.5 rounded-card bg-fill-2 px-3 py-2.5 ${className ?? ""}`}
    >
      <Icon name="alert-circle-outline" size={18} color={colors.text3} />
      <Text
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        className="font-normal min-w-0 flex-1 text-label text-muted-foreground"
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
