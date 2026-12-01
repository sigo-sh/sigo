import {
  DESKTOP_MENU_ACTIONS,
  DESKTOP_TERMINAL_EXIT,
  desktopShortcutBindings,
  isAppleKeyboard,
  isShortcutId,
  isTerminalEditShortcut,
  resolveShortcutBindings,
  SHORTCUT_ACTIONS,
  TERMINAL_EDIT_SHORTCUTS,
  shortcutChordLabel,
  shortcutTriggerLabel,
  webKeyboardHost,
  webShortcutChord,
  type BindingIssue,
  type DesktopTerminalExit,
  type ShortcutBindingEnvironment,
  type ShortcutId,
  type ShortcutObservation,
  type ShortcutOverride,
} from "@sigo/keymap";

export const bindingIssueLabel: Readonly<Record<BindingIssue, string>> = {
  fixed: "此快捷键由宿主或终端焦点规则管理。",
  "unsupported-scope": "此动作在当前宿主不支持此作用域。",
  "host-reserved": "此组合由系统或浏览器保留。请选择其他组合。",
  "host-reservation-unknown": "当前布局无法确认此物理键是否用于整页缩放，已停用。可在编辑器试按。",
  "terminal-exit-reserved": "此组合是本机退出终端输入的路径，已停用。",
  "protected-input": "此组合用于输入法或键盘导航，不能绑定。",
  "confirm-program-input": "保存后，可执行的应用动作会拦截原本交给终端程序的输入。",
  "possible-conflict": "当前布局无法确认 Shift 后的字符，可能与默认快捷键重叠。",
  conflict: "绑定在重叠的作用域中有冲突，已停用。",
};

const nativeDefaults = new Set<ShortcutId>(DESKTOP_MENU_ACTIONS.map(({ id }) => id));
const webDefaults = Object.keys(SHORTCUT_ACTIONS).filter(
  (id): id is ShortcutId =>
    isShortcutId(id) && Boolean(webShortcutChord(id, true) || webShortcutChord(id, false)),
);

export function createShortcutConfiguration(
  desktop: boolean,
  actions: Iterable<ShortcutId>,
  overrides: readonly ShortcutOverride[],
  layout?: ReadonlyMap<string, string>,
  confirmed: ReadonlySet<ShortcutId> = new Set(),
  terminalExit?: DesktopTerminalExit,
) {
  const { userAgent } = navigator;
  const browser = webKeyboardHost(userAgent);
  const apple = desktop ? browser.platform === "macos" : isAppleKeyboard(userAgent);
  const environment = {
    ...browser,
    // 沿用桌面快捷键的平台识别；非桌面用户代理出现在测试和移动 Web。
    platform: desktop && browser.platform === "other" ? "linux" : browser.platform,
    host: desktop ? "desktop" : "web",
    apple,
    layout,
    terminalExit: desktop ? (terminalExit ?? DESKTOP_TERMINAL_EXIT) : terminalExit,
  } satisfies ShortcutBindingEnvironment;
  const supported = new Set<ShortcutId>(desktop ? nativeDefaults : webDefaults);
  if (environment.platform === "macos") {
    for (const id of TERMINAL_EDIT_SHORTCUTS) supported.add(id);
  }
  for (const id of actions) supported.add(id);
  const hasDefault = (id: ShortcutId) =>
    !desktop || nativeDefaults.has(id) || isTerminalEditShortcut(id);
  const resolve = (entries: readonly ShortcutOverride[], observation?: ShortcutObservation) =>
    resolveShortcutBindings(environment, supported, entries, hasDefault, observation);
  const resolveImport = (
    entries: readonly ShortcutOverride[],
    terminalExit: DesktopTerminalExit | undefined,
  ) =>
    resolveShortcutBindings(
      desktop ? { ...environment, terminalExit } : environment,
      supported,
      entries,
      hasDefault,
      undefined,
      { terminalExit },
    );
  const effective = resolve(overrides);
  const { platform } = environment;

  function labels(id: ShortcutId): readonly string[] {
    const active = effective.bindings.filter(({ action }) => action === id);
    const custom = active
      .filter(({ origin }) => origin === "user")
      .map(({ trigger }) => shortcutTriggerLabel(trigger, apple));
    if (!active.some(({ origin }) => origin === "default")) return custom;
    if (isTerminalEditShortcut(id))
      return [...desktopShortcutBindings(id, "macos", true), ...custom];
    if (desktop && platform !== "other") {
      const known = confirmed.has(id);
      const defaults = desktopShortcutBindings(id, platform, known);
      return [...(!known && custom.length > 0 ? defaults.slice(1) : defaults), ...custom];
    }
    const defaultChord = webShortcutChord(id, apple);
    return defaultChord
      ? [shortcutChordLabel(defaultChord, apple ? "macos" : "linux"), ...custom]
      : custom;
  }

  return { environment, overrides, effective, supported, resolve, resolveImport, labels };
}

export type ShortcutConfiguration = ReturnType<typeof createShortcutConfiguration>;

export function sameShortcutEnvironment(
  expected: ShortcutBindingEnvironment,
  current: ShortcutBindingEnvironment,
): boolean {
  if (
    expected.host !== current.host ||
    expected.platform !== current.platform ||
    expected.browser !== current.browser ||
    expected.apple !== current.apple ||
    expected.terminalExit !== current.terminalExit
  )
    return false;
  const first = expected.layout;
  const second = current.layout;
  return (
    first === second ||
    (first !== undefined &&
      second !== undefined &&
      first.size === second.size &&
      Array.from(first).every(([code, character]) => second.get(code) === character))
  );
}
