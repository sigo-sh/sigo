import type { ComponentType } from "react";

import type { GalleryId } from "./catalog.ts";

/** 一页 Gallery：`covers` 列出本页渲染的组件库导出（覆盖率测试据此核对），`render` 画全部状态。 */
export interface GalleryEntry {
  readonly covers: readonly unknown[];
  readonly render: ComponentType;
}

/** 一个分组文件导出的若干页；id 只能取自 catalog。 */
export type GalleryGroup = Partial<Record<GalleryId, GalleryEntry>>;
