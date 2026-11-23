// `ui` 的 Gallery 门（ADR-0185 决策 7，SIGLA-1592）：与 `./index` / `./testing` 并列的第三道公开门，
// 只给 `src/screens/dev/ui-gallery/` 与测试用——别处 import 是 lint error（`mobile-ui-entry/no-deep-ui-import`）。
// 单独成门是为了让故事注册表只沿 Gallery 屏的 testnet 动态 import 进包，不随生产入口进 mainnet 产物。
export { galleryEntryById, gallerySections, type GalleryEntry } from "./gallery-kit/registry";
export type { GalleryCase, GalleryStory } from "./gallery-kit/story";
export { UI_LAYERS, type UiLayer } from "./gallery-kit/storyPath";
