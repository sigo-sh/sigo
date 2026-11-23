import { useMediaQuery } from "./use-media-query";

/** 官方 Staking/Earn/Leverage 等弹窗底部 sheet 的统一断点（SIGLA-1155 已用同值）。 */
export const COMPACT_VIEWPORT_MAX_WIDTH = 1000;
const COMPACT_VIEWPORT_MEDIA_QUERY = `(max-width: ${COMPACT_VIEWPORT_MAX_WIDTH}px)`;

/** 与具体页面/业务无关的 ≤1000px 判据，供任意弹窗在居中 Dialog 与贴底 Drawer 间切换。 */
export function useIsCompactViewport(): boolean {
  return useMediaQuery(COMPACT_VIEWPORT_MEDIA_QUERY);
}
