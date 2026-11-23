/**
 * outcomeCardPalette —— 浏览卡片行圆点色值（SIGLA-1357 实测），独立成文件供
 * `OutcomeBrowseCard` 与 `OutcomeDetailPage`（SIGLA-1361 概率图图例）共用同一色板，
 * 不把非组件常量塞进组件文件破坏 Fast Refresh（react-doctor only-export-components）。
 */
export const ROW_PALETTE_DOT_COLORS = ["#106EB4", "#DF925A", "#BC669E", "#3E328D"] as const;
