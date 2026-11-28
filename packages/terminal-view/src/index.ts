// @sigo/terminal-view 公开入口：Web 与桌面唯一的终端视图实现（ADR-0013）。
// 不暴露内部输入框、覆盖层或 ghostty-web 类型。
export { InvalidTerminalAppearance } from "./appearance.ts";
export type {
  CursorStyle,
  TerminalAppearance,
  TerminalAppearanceUpdate,
  TerminalTheme,
} from "./appearance.ts";
export { loadTerminalEngine } from "./engine.ts";
export type { LoadTerminalEngineOptions, TerminalEngine } from "./engine.ts";
export { mountTerminalView } from "./view.ts";
export type {
  TerminalInput,
  TerminalScroll,
  TerminalView,
  TerminalViewEvents,
  TerminalViewOptions,
} from "./view.ts";
