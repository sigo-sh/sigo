import { useMediaQuery } from "./use-media-query.js";

/** 窄视口断点：≤1000px 时弹窗在居中 Dialog 与贴底 Drawer 间切换。 */
export const COMPACT_VIEWPORT_MAX_WIDTH = 1000;
const COMPACT_VIEWPORT_MEDIA_QUERY = `(max-width: ${COMPACT_VIEWPORT_MAX_WIDTH}px)`;

/** 与具体页面/业务无关的 ≤1000px 判据。 */
export function useIsCompactViewport(): boolean {
  return useMediaQuery(COMPACT_VIEWPORT_MEDIA_QUERY);
}
