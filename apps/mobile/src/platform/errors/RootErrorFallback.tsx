// 根边界的回退 UI（SIGLA-713 三层之①）——expo-router 的 `ErrorBoundary` 路由段导出契约
// （`{error, retry}`，retry 返回 Promise，见 expo-router `views/Try.ts`）。
//
// ⚠️ 不用任何 App 内 hook（useLingui/useThemeColors/useRouter）：这层兜的正是「RootLayout 本体
// （含 provider 树）渲染期抛出」——抛出点可能在 Lingui/Theme/Query 等 provider 挂载之前，
// 此时那些 context 压根不存在。硬编码英文文案是这层的代价，不是遗漏。
import { useEffect } from "react";
import { Text, View } from "react-native";
import type { ErrorBoundaryProps } from "expo-router";

import { Button, Icon } from "../../ui";
import { typeRamp } from "../theme/typeRamp.generated";
import { reportBoundaryError } from "./reportBoundaryError";

const logRootBoundaryError = reportBoundaryError("root");

// 🎨 hex 具名豁免（ADR-0185 决策 6「主题加载前渲染的兜底面」，名单在 tooling/eslint-rules/mobile-color.mjs）：
// 本面兜的是 RootLayout 渲染期抛出，抛出点可能早于 Theme provider，`useThemeColors()` / 语义类都可能不可用，
// 故本面的色值就地写死（恒深色）。

export function RootErrorFallback({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => {
    logRootBoundaryError(error, { componentStack: null });
  }, [error]);

  return (
    <View style={styles.container}>
      <Icon name="alert-circle-outline" size={40} color="#8a8a94" />
      <Text style={styles.title}>Sigla ran into a problem and needs to restart this screen.</Text>
      {__DEV__ && <Text style={styles.detail}>{error.message}</Text>}
      <Button variant="secondary" onPress={() => void retry()}>
        Retry
      </Button>
    </View>
  );
}

const styles = {
  container: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    padding: 24,
    backgroundColor: "#0b0b0f",
  },
  title: {
    color: "#f5f5f7",
    fontSize: typeRamp.title.size,
    lineHeight: typeRamp.title.lineHeight,
    fontWeight: "600",
    textAlign: "center",
  },
  detail: {
    color: "#8a8a94",
    fontSize: typeRamp.label.size,
    lineHeight: typeRamp.label.lineHeight,
    textAlign: "center",
  },
} as const;
