// 故事文件路径 → 层 / 路由 id / 标题（SIGLA-1592）。纯函数：metro `require.context` 的 key
// 与 vitest `import.meta.glob` 的 key 都喂它（前者 `./primitives/button/Button.gallery.tsx`，
// 后者带 `../` 前缀），两边推出同一份结果。
export const UI_LAYERS = ["foundation", "primitives", "patterns", "trading", "infra"] as const;
export type UiLayer = (typeof UI_LAYERS)[number];

export interface StoryLocation {
  readonly layer: UiLayer;
  /** 组件文件夹名（kebab-case），即 `sigla-testnet://dev/ui/<id>` 的路由参数。 */
  readonly id: string;
  /** 文件名去掉 `.gallery.tsx`，即组件名。 */
  readonly title: string;
}

const STORY_PATH =
  /(?:^|\/)(foundation|primitives|patterns|trading|infra)\/([a-z0-9-]+)\/([A-Za-z0-9]+)\.gallery\.tsx$/;

/** 不在「层/组件文件夹/X.gallery.tsx」形状上返回 null（同步闸据此报错，不静默丢）。 */
export function storyLocationOf(path: string): StoryLocation | null {
  const match = STORY_PATH.exec(path);
  if (match === null) return null;
  const [, layer, id, title] = match;
  return { layer: layer as UiLayer, id, title };
}
