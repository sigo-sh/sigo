// 故事注册表（SIGLA-1592）：metro `require.context` 扫 `src/ui/**/*.gallery.tsx`，新增故事零登记。
// 🔒 只经 `ui/gallery.ts` 门、且只被 Gallery 屏在 testnet 分支里动态 `import()`——mainnet 包里那条
// 分支常量折叠为空，本模块与全部故事连同依赖边一起不进产物（ADR-0185 决策 7）。
// vitest 跑不了 `require.context`：同步闸测试用 `import.meta.glob` 走同一个 `storyLocationOf`。
import type { GalleryStory } from "./story";
import { storyLocationOf, UI_LAYERS, type StoryLocation, type UiLayer } from "./storyPath";

export interface GalleryEntry extends StoryLocation {
  readonly story: GalleryStory;
}

function loadEntries(): readonly GalleryEntry[] {
  const context = require.context("..", true, /\.gallery\.tsx$/);
  return context.keys().flatMap((key) => {
    const location = storyLocationOf(key);
    if (location === null) return [];
    const { story } = context<{ story: GalleryStory }>(key);
    return [{ ...location, story }];
  });
}

const ENTRIES = loadEntries();

/** 按五层分节（层序固定、层内按标题字母序；`filter` 已是新数组，就地 `sort` 不碰 ENTRIES）；空层也留节。 */
export const gallerySections: readonly { layer: UiLayer; entries: readonly GalleryEntry[] }[] =
  UI_LAYERS.map((layer) => ({
    layer,
    entries: ENTRIES.filter((entry) => entry.layer === layer).sort((a, b) =>
      a.title.localeCompare(b.title),
    ),
  }));

export function galleryEntryById(id: string): GalleryEntry | undefined {
  return ENTRIES.find((entry) => entry.id === id);
}
