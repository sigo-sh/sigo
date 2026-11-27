import type { ReactNode } from "react";

/** 一个组件的一种状态：标签写变体 / 状态取值，渲染只用固定 fixture。 */
export interface GalleryState {
  readonly label: string;
  readonly render: () => ReactNode;
}

/** 一个组件的全部状态。`component` 必须是 `ui/index.ts` 导出的组件名（覆盖测试按它核对）。 */
export interface GalleryEntry {
  readonly component: string;
  readonly states: readonly GalleryState[];
}

export interface GalleryGroup {
  readonly key: string;
  readonly label: string;
  readonly entries: readonly GalleryEntry[];
}
