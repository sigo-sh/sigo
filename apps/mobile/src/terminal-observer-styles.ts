import { StyleSheet } from "react-native";

// 终端页的布局样式（从 terminal-observer.tsx 拆出，组件只引用）。
export const terminalObserverStyles = StyleSheet.create({
  observer: { flex: 1 },
  /** 终端画布占满页头、提示和输入栏之间的剩余高度；大尺寸终端在内部滚动，不把输入栏挤出屏幕。 */
  terminalFrame: { flex: 1 },
  terminalPane: { flex: 1 },
  /** 断线保帧：最后画面调暗，但保留真实终端内容。 */
  frameScrim: { opacity: 0.55 },
  /** 连接已断：草稿仍可见，整体置灰并禁用发送。 */
  dimmedComposer: { opacity: 0.6 },
  emptyFrame: { justifyContent: "center" },
  /** 横屏 + 键盘时只留「更多」，不给标题区占高度。 */
  compactHeader: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    paddingHorizontal: 16,
  },
  alertRow: { paddingHorizontal: 16, paddingVertical: 4 },
  hint: { paddingHorizontal: 16, paddingBottom: 4 },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  textPanel: { paddingTop: 8 },
  textContent: { padding: 16 },
});
