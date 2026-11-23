// sigla-drawer-edge 原生模块的 JS 入口（壳内只由 `src/ui/infra/drawer-edge` 消费，iOS / Android）。
import type { ViewProps } from "react-native";
import { requireNativeView } from "expo";

/** `onEdgePan` 的原生负载（Reanimated `useEvent` 收到的是扁平对象，无 `nativeEvent` 包装）。 */
export interface DrawerEdgeNativePayload {
  /** 1 began · 2 changed · 3 ended · 4 cancelled / failed */
  readonly state: number;
  readonly translationX: number;
  readonly velocityX: number;
  readonly eventName: string;
}

export interface DrawerEdgeHostViewProps extends ViewProps {
  readonly enabled: boolean;
  /** iOS only（Android 忽略）：edgeStartPan = 自定义「左 20pt 起手 + 横向右移」pan；screenEdge = 系统 UIScreenEdgePan（仅真机手感对照）。 */
  readonly kind: "edgeStartPan" | "screenEdge";
  /** Reanimated `useEvent` 返回的处理器（类型在调用点断开一次，同 useSwipeTabsPager 的 onPageScroll）。 */
  readonly onEdgePan?: unknown;
}

export const DrawerEdgeHostView = requireNativeView<DrawerEdgeHostViewProps>(
  "SiglaDrawerEdge",
  "DrawerEdgeHostView",
);
