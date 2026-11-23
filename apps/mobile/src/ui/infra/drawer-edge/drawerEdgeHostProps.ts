// 抽屉左边缘手势门（SIGLA-2352 iOS / SIGLA-2357 Android）的共用契约：原生宿主（两端）与 vitest 直通版签名一致。
import type { ReactNode } from "react";

export type DrawerEdgePanState = "began" | "changed" | "ended" | "cancelled";

/** 交给 `onEdgePan` 的一帧：位移与速度都是相对窗口、pt / pt·s⁻¹，从起手点累计。 */
export interface DrawerEdgePanEvent {
  readonly state: DrawerEdgePanState;
  readonly translationX: number;
  readonly velocityX: number;
}

/** iOS only（Android 忽略）：edgeStartPan = 自定义「左 20pt 起手 + 横向右移」pan（默认）；screenEdge = 系统 UIScreenEdgePan，只作真机手感对照。 */
export type DrawerEdgeKind = "edgeStartPan" | "screenEdge";

export interface DrawerEdgeHostProps {
  /** 关掉只停识别器，宿主与子树不重挂（NativeTabs 恒挂）。 */
  readonly enabled: boolean;
  readonly kind?: DrawerEdgeKind;
  /** 🔴 必须是 worklet：在 UI 线程同步执行，不经 JS 线程。 */
  readonly onEdgePan: (event: DrawerEdgePanEvent) => void;
  readonly children: ReactNode;
}
