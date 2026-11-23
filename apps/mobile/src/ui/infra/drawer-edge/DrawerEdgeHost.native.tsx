// 底座 · 全局抽屉左边缘手势门（ADR-0286 §6 第 1 / 6 条）：iOS / Android 共用的原生实现（metro 按 `.native` 后缀取）。
// 原生宿主（`modules/sigla-drawer-edge`）包住子树，左缘 20pt 起手 + 横向右移才成立，子树里的 pan / 滚动让它先判：
// - iOS（SIGLA-2352）：自定义 pan 识别器，子树所有 pan（pager-view / ScrollView / FlashList / RNGH）require(toFail:) 它；
// - Android（SIGLA-2357）：宿主 ViewGroup 父容器拦截，手势导航下只在左缘排除带内生效。
// 进度经 Fabric 事件 `onEdgePan` 交 Reanimated `useEvent`，在 UI 线程同步消费。全仓只此一处引用该原生模块（单门）。
import { StyleSheet } from "react-native";
import Animated, { useEvent } from "react-native-reanimated";

import {
  DrawerEdgeHostView,
  type DrawerEdgeNativePayload,
} from "../../../../modules/sigla-drawer-edge/src";
import type { DrawerEdgeHostProps, DrawerEdgePanState } from "./drawerEdgeHostProps";

// 模块级只建一次（每调一次 createAnimatedComponent 造一个新组件类型）
const AnimatedDrawerEdgeHostView = Animated.createAnimatedComponent(DrawerEdgeHostView);

export function DrawerEdgeHost({
  enabled,
  kind = "edgeStartPan",
  onEdgePan,
  children,
}: DrawerEdgeHostProps) {
  const handler = useEvent<DrawerEdgeNativePayload>(
    (event) => {
      "worklet";
      if (!event.eventName.includes("EdgePan")) return;
      // 原生码：1 began · 2 changed · 3 ended · 其余 cancelled / failed
      let state: DrawerEdgePanState = "cancelled";
      if (event.state === 1) state = "began";
      else if (event.state === 2) state = "changed";
      else if (event.state === 3) state = "ended";
      onEdgePan({ state, translationX: event.translationX, velocityX: event.velocityX });
    },
    ["onEdgePan"],
    // 每次渲染换上最新的 onEdgePan：调用方的 worklet 捕获了屏宽、减少动态效果这类会变的值，
    // 不 rebuild 就永远停在首帧的闭包
    true,
  );

  return (
    <AnimatedDrawerEdgeHostView
      style={styles.fill}
      enabled={enabled}
      kind={kind}
      onEdgePan={handler}
    >
      {children}
    </AnimatedDrawerEdgeHostView>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
