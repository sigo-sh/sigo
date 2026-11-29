// @sigo/terminal-view 公开入口：Web 与桌面唯一的终端视图实现（ADR-0013）。
// 不暴露内部输入框、覆盖层或 ghostty-web 类型。
export { ANSI_SLOTS, InvalidTerminalAppearance } from "./appearance.ts";
export type {
  AnsiSlot,
  CursorStyle,
  TerminalAppearance,
  TerminalAppearanceUpdate,
  TerminalTheme,
} from "./appearance.ts";
export { loadTerminalEngine } from "./engine.ts";
export type { TerminalEngine } from "./engine.ts";
export { mountTerminalView } from "./view.ts";
export type {
  ExternalRendererLook,
  ExternalRendererOverlay,
  ExternalTerminalModel,
  ExternalTerminalRenderer,
  TerminalCell,
  TerminalModelColors,
  TerminalPrediction,
} from "./model.ts";
export type {
  TerminalInput,
  TerminalKeyEvent,
  TerminalMouseEvent,
  TerminalScroll,
  TerminalView,
  TerminalViewEvents,
  TerminalViewOptions,
} from "./view-api.ts";
