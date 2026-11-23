// 组件 Gallery 的故事契约（ADR-0185 决策 7，SIGLA-1592）。
// 每个组件文件夹一份 `<Component>.gallery.tsx`，`export const story = defineStory({...})`；
// 层与路由 id 由文件路径推出（`storyPath.ts`），故事里不重复声明。
// 文案是开发者 / 设计师工具，不走 i18n（同 `screens/dev/KeyVaultSelfTestScreen`）。
import type { ComponentType } from "react";

import type * as UiEntry from "..";

/** 入口 `ui/index.ts` 的运行时导出名——故事认领的组件必须真的从入口导出（改名即 tsc 红）。 */
export type UiExportName = keyof typeof UiEntry;

export interface GalleryCase {
  /** 变体 / 状态名，如 `accent · md`、`disabled`。 */
  readonly label: string;
  /** 模块级具名组件（要 state 的交互演示可在内部用 hook）。 */
  readonly Demo: ComponentType;
}

export interface GalleryStory {
  /** 本故事覆盖的入口组件导出（同步闸按它对账：一个文件夹多导出时全列上）。 */
  readonly components: readonly [UiExportName, ...UiExportName[]];
  /** 一句用途与使用判据：什么时候用它、什么时候别用。 */
  readonly summary: string;
  readonly cases: readonly [GalleryCase, ...GalleryCase[]];
}

export function defineStory(story: GalleryStory): GalleryStory {
  return story;
}
