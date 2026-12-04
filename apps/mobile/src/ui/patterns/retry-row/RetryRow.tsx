// 重试行：「重试」按钮 + 在途时的一行播报。StatePanel / ErrorCard / DegradedNotice 共用。
// 在途另起一条 live region 文本，不换按钮文案——按钮的 accessibilityLabel 会盖住子文本。
import { Text, View } from "react-native";

import { Button } from "../../primitives/button/Button.tsx";

export interface RetryRowProps {
  readonly onRetry: () => void;
  readonly isRetrying?: boolean | undefined;
  /** 具名读屏名（同屏多处重试时区分）；省略即读按钮文案。 */
  readonly accessibilityLabel?: string | undefined;
  readonly testID?: string | undefined;
}

export function RetryRow({
  onRetry,
  isRetrying = false,
  accessibilityLabel,
  testID,
}: RetryRowProps) {
  return (
    <View className="flex-row items-center gap-2">
      {isRetrying ? (
        <Text
          testID={testID === undefined ? undefined : `${testID}-status`}
          accessibilityLiveRegion="polite"
          className="text-label text-fg-subtle"
        >
          Retrying…
        </Text>
      ) : null}
      <Button
        testID={testID}
        accessibilityLabel={accessibilityLabel}
        onPress={onRetry}
        disabled={isRetrying}
        variant="secondary"
        size="regular"
      >
        Retry
      </Button>
    </View>
  );
}
