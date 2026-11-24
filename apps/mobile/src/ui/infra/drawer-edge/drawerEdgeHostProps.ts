// 抽屉左边缘手势门的共用契约。Herdbeat 没有原生抽屉 / 边缘识别器，当前两端直通；
// 接抽屉后只在原生实现里消费 `onEdgePan`，本签名不变。
import type { ReactNode } from "react";

export type DrawerEdgePanState = "began" | "changed" | "ended" | "cancelled";

export interface DrawerEdgePanEvent {
  readonly state: DrawerEdgePanState;
  readonly translationX: number;
  readonly velocityX: number;
}

export type DrawerEdgeKind = "edgeStartPan" | "screenEdge";

export interface DrawerEdgeHostProps {
  readonly enabled: boolean;
  readonly kind?: DrawerEdgeKind;
  readonly onEdgePan: (event: DrawerEdgePanEvent) => void;
  readonly children: ReactNode;
}
