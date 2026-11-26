// iPad 双栏（IPadSplit）的断点：按窗口宽度切换，不按设备类型（iPadOS 26 起窗口可自由缩放，
// Apple 不公布最小窗口宽度和 size class 阈值）。断点 = 侧栏最小宽 + 终端最少列数所需宽度；
// 窄于断点退回手机的 Inbox / Spaces 底部标签。数值依据见 SIGO-95 票评论（iPad 模拟器实测）。

/** 侧栏最小宽：Inbox 行要放下方块、标题、状态点和时长（IPadSplit 画板 1180 宽时侧栏 340）。 */
export const SIDEBAR_MIN_WIDTH = 320;
/** 侧栏最大宽：再宽只是让终端少几列。 */
export const SIDEBAR_MAX_WIDTH = 360;
/** 右栏终端至少要放下的列数：80 列是终端程序默认假设的最小宽度。 */
export const MIN_TERMINAL_COLUMNS = 80;
/**
 * 终端单元格宽（点）：expo-libghostty 默认 14pt 等宽字体在 iPad 模拟器上 onResize 报的 cellWidth。
 * 换字号时随之变化；断点只按默认字号算。
 */
export const TERMINAL_CELL_WIDTH = 8;

/** 双栏所需的最小窗口宽：侧栏最小宽 + 80 列终端。 */
export const SPLIT_MIN_WIDTH = SIDEBAR_MIN_WIDTH + MIN_TERMINAL_COLUMNS * TERMINAL_CELL_WIDTH;

export type SplitLayout = { split: false } | { split: true; sidebarWidth: number };

/** 按窗口宽度选布局：够宽就双栏，侧栏占约 29%（画板 340 / 1180），夹在最小与最大宽之间。 */
export function splitLayout(windowWidth: number): SplitLayout {
  if (windowWidth < SPLIT_MIN_WIDTH) return { split: false };
  const sidebarWidth = Math.min(
    SIDEBAR_MAX_WIDTH,
    Math.max(SIDEBAR_MIN_WIDTH, Math.round(windowWidth * (340 / 1180))),
  );
  return { split: true, sidebarWidth };
}
