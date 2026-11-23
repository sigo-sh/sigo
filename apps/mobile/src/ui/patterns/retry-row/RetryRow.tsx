// 状态族 · 重试行（SIGLA-1595）—— 「Retry」按钮 + 在途时的一行「Retrying…」播报。
// StatePanel / ErrorCard / DegradedNotice 的重试都走它，全仓只此一份重试交互。
//
// 🔒 在途另起一条 live region 文本，**不换按钮文案**：RN 把 `accessibilityLabel` 盖在 Pressable 上，
// 子文本对读屏与 agent-device / Maestro 都不可见——换文案等于「屏上变了、可断言面没变」。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { Button } from "../../primitives/button/Button";

export interface RetryRowProps {
  readonly onRetry: () => void;
  /** 重试在途：按钮按不动（单飞），旁边播报「Retrying…」。 */
  readonly isRetrying?: boolean;
  /** 具名读屏名（如 `Retry loading trade history`）——同屏有多处重试时用它区分；省略即读按钮文案。 */
  readonly accessibilityLabel?: string;
  /** 落在按钮上；在途播报派生 `${testID}-status`。 */
  readonly testID?: string;
}

export function RetryRow({
  onRetry,
  isRetrying = false,
  accessibilityLabel,
  testID,
}: RetryRowProps) {
  const { t } = useLingui();
  return (
    <View className="flex-row items-center gap-2">
      {isRetrying ? (
        <Text
          testID={testID === undefined ? undefined : `${testID}-status`}
          accessibilityLiveRegion="polite"
          className="text-label text-text-3"
        >
          {t`Retrying…`}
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
        {t`Retry`}
      </Button>
    </View>
  );
}
