// @sigo/terminal-view 公开入口：Web 与桌面唯一的终端视图实现（ADR-0013）。
// 不暴露内部输入框、指针层或读屏层。
export { ANSI_SLOTS, InvalidTerminalAppearance } from "./appearance.ts";
export type {
  AnsiSlot,
  CursorStyle,
  TerminalAppearance,
  TerminalAppearanceUpdate,
  TerminalTheme,
} from "./appearance.ts";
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
  TerminalHistoryScrollBlock,
  TerminalInput,
  TerminalKeyEvent,
  TerminalLegacyEdit,
  TerminalOptionKey,
  TerminalOptionMode,
  TerminalMouseEvent,
  TerminalPasteBlock,
  TerminalPasteFailure,
  TerminalPasteMode,
  TerminalRange,
  TerminalScroll,
  TerminalSearchOutcome,
  TerminalSearchState,
  TerminalSelectGesture,
  TerminalSelectOutcome,
  TerminalView,
  TerminalViewEvents,
  TerminalViewHost,
  TerminalViewOptions,
  TerminalViewSearchOptions,
} from "./view-api.ts";
