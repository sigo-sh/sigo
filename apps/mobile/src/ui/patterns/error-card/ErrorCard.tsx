// 状态族 · 终态失败卡（SIGLA-1595）—— 断网图标 + 红字说明 + 可选提示语 + 重试（带在途态）。
// 用于「零行会被误读成金融结论」的面：历史表、账户摘要、返佣数据——失败必须说清是失败，不能印成空。
//
// 判据：只要一句灰字 + 重试 ⇒ `StatePanel`；旧数据还在、只是没刷上 ⇒ `DegradedNotice`。
import { Text, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Card } from "../../primitives/card/Card";
import { Icon } from "../../primitives/icon/Icon";
import { RetryRow } from "../retry-row/RetryRow";

type ErrorCardVariant = "plain" | "card";

interface ErrorCardProps {
  /** 落在根节点；重试按钮派生 `${testID}-retry`。 */
  readonly testID: string;
  /** 安全说明（不透传底层 error message）。 */
  readonly message: string;
  /** 说明下的一行弱提示（如「检查网络后重试」）。 */
  readonly hint?: string;
  readonly onRetry: () => void;
  readonly isRetrying?: boolean;
  /** 重试的具名读屏名，见 `RetryRow`。 */
  readonly retryLabel?: string;
  /** `plain` = 直接铺在列表内容位（默认）；`card` = 自带卡片面，独立摆在页面上。 */
  readonly variant?: ErrorCardVariant;
  /** 只收布局类（外边距 / 宽度），不覆盖颜色与内边距。 */
  readonly className?: string;
}

export function ErrorCard({
  testID,
  message,
  hint,
  onRetry,
  isRetrying,
  retryLabel,
  variant = "plain",
  className,
}: ErrorCardProps) {
  const colors = useThemeColors();
  const body = (
    <>
      <Icon name="cloud-offline-outline" size={22} color={colors.text3} />
      <Text
        accessibilityRole="alert"
        accessibilityLiveRegion="assertive"
        className="font-normal text-center text-body text-short"
      >
        {message}
      </Text>
      {hint === undefined ? null : (
        <Text className="font-normal text-center text-label text-text-3">{hint}</Text>
      )}
      <RetryRow
        testID={`${testID}-retry`}
        onRetry={onRetry}
        isRetrying={isRetrying}
        accessibilityLabel={retryLabel}
      />
    </>
  );

  if (variant === "card") {
    return (
      <Card testID={testID} className={className}>
        <View className="items-center gap-2 py-2">{body}</View>
      </Card>
    );
  }
  return (
    <View testID={testID} className={`items-center gap-2 py-10 ${className ?? ""}`}>
      {body}
    </View>
  );
}
