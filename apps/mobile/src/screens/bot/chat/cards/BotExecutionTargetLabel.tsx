// 卡片外壳的执行端标签（SIGLA-2244，ADR-0261 §8）：云电脑卡标「在云电脑上」，桌面节点卡复用同一渲染位标「在 <电脑名> 上」。
// 解码侧认不出的执行端是 null → 不标、不崩。渲染归卡片外壳（`BotThreadCard`），卡片本身不管。
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import type { ExecutionTarget } from "@sigla/execution-target";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";

export function BotExecutionTargetLabel({ target }: { target: ExecutionTarget | null }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  // 测试与旧壳可能不带这个字段：undefined 与 null 一样不标。
  if (target === null || target === undefined) return null;
  let body;
  switch (target.kind) {
    case "computer":
      body = t`On the cloud computer`;
      break;
    case "desktop":
      body = <Trans>On {target.name}</Trans>;
      break;
    default:
      return null;
  }
  return (
    <View testID="bot-card-execution-target">
      <Text className="text-label" style={{ color: colors.text3 }}>
        {body}
      </Text>
    </View>
  );
}
