import type {
  BindingScope,
  KeyboardPreferences,
  KeyboardPlatform,
  ShortcutOverride,
  ShortcutTrigger,
} from "./binding-schema.ts";
import {
  isHardProtectedShortcut,
  matchesShortcutTrigger,
  projectedShortcutPress,
  shortcutTriggersOverlap,
  triggerFromDefault,
  type ShortcutPress,
} from "./binding-trigger.ts";
import {
  DESKTOP_DEFAULTS,
  desktopDefaultChords,
  desktopPageZoomAction,
  isTerminalEditShortcut,
  isTerminalFontShortcut,
  type ShortcutId,
} from "./desktop-defaults.ts";
import { desktopFontCharacter, windowsTabCharacter } from "./key-character.ts";
import {
  DESKTOP_TERMINAL_EXIT,
  matchesTerminalExit,
  WEB_TERMINAL_EXIT_CANDIDATES,
} from "./terminal-focus.ts";
import {
  isWebHostKey,
  matchWebShortcut,
  webShortcutChord,
  type WebKeyboardHost,
} from "./web-shortcuts.ts";

type Binding = {
  action: ShortcutId;
  scope: BindingScope | "application";
  trigger: ShortcutTrigger;
  origin: "default" | "user" | "terminal";
  allowProgramInput?: boolean | undefined;
};

export type BindingIssue =
  | "fixed"
  | "unsupported-scope"
  | "host-reserved"
  | "protected-input"
  | "confirm-program-input"
  | "conflict";

export interface ShortcutBindingEnvironment {
  readonly host: KeyboardPreferences["host"];
  readonly platform: KeyboardPlatform;
  readonly apple?: boolean;
  readonly browser?: WebKeyboardHost["browser"];
  readonly layout?: ReadonlyMap<string, string> | undefined;
}

export interface EffectiveShortcutBindings {
  readonly bindings: readonly Binding[];
  readonly terminalPasses: readonly Binding[];
  readonly issues: ReadonlyMap<
    ShortcutId,
    { reason: BindingIssue; conflicts: readonly ShortcutId[] }
  >;
}

/** 仅用于当前编辑预览的录制事件和布局。配置保存时仍只存 ShortcutOverride。 */
export interface ShortcutObservation {
  readonly action: ShortcutId;
  readonly press: ShortcutPress;
  readonly layout: ShortcutBindingEnvironment["layout"];
}

export function isFixedShortcut(
  action: ShortcutId,
  { host, platform }: ShortcutBindingEnvironment,
): boolean {
  return (
    action === "enter-terminal-input" ||
    action === "leave-terminal-input" ||
    ((action === "copy" || action === "paste") && (host === "web" || platform === "macos"))
  );
}

export function shortcutBindingScopes(
  action: ShortcutId,
  environment: ShortcutBindingEnvironment,
): readonly BindingScope[] {
  if (isFixedShortcut(action, environment)) return [];
  if (isTerminalEditShortcut(action) && environment.platform !== "macos") return [];
  const scope = DESKTOP_DEFAULTS[action][0];
  if (scope === "search" || scope === "pane-entry") return [];
  if (scope === "terminal" || environment.host === "web") return ["terminal"];
  return ["workbench", "terminal"];
}

function defaultScope(
  action: ShortcutId,
  environment: ShortcutBindingEnvironment,
): Binding["scope"] {
  const { host, platform } = environment;
  if (host === "web" || DESKTOP_DEFAULTS[action][0] === "terminal") return "terminal";
  if (platform !== "macos" && action === "settings") return "workbench";
  return "application";
}

function defaultBindings(action: ShortcutId, environment: ShortcutBindingEnvironment): Binding[] {
  const { host, platform, apple = platform === "macos" } = environment;
  if (
    isFixedShortcut(action, environment) ||
    shortcutBindingScopes(action, environment).length === 0
  )
    return [];
  const chords =
    (host === "desktop" || isTerminalEditShortcut(action)) && platform !== "other"
      ? desktopDefaultChords(action, platform)
      : [webShortcutChord(action, apple)];
  const scope = defaultScope(action, environment);
  return chords.flatMap((chord) => {
    const trigger = chord && triggerFromDefault(chord);
    if (!trigger) return [];
    // Web 默认表使用 KeyX 标记显示字符，实际匹配沿共享 Web 字符解析。
    const effectiveTrigger: ShortcutTrigger =
      host === "web" && trigger.kind === "physical" && /^Key[A-Z]$/.test(trigger.code)
        ? {
            kind: "character",
            key: trigger.code.slice(3).toLowerCase(),
            modifiers: trigger.modifiers,
          }
        : trigger;
    return [{ action, scope, trigger: effectiveTrigger, origin: "default" as const }];
  });
}

function reservedByHost(press: ShortcutPress, environment: ShortcutBindingEnvironment): boolean {
  const { host, platform, browser = "other", apple = platform === "macos" } = environment;
  const key = press.key.toLowerCase();
  if (
    press.key === "PrintScreen" ||
    (press.key === "Tab" && (press.altKey || press.metaKey)) ||
    (apple && press.metaKey && (press.key === " " || press.key === "Space")) ||
    (!press.altKey && !press.shiftKey && key === "v" && (apple ? press.metaKey : press.ctrlKey))
  )
    return true;
  if (host === "web") {
    return (
      WEB_TERMINAL_EXIT_CANDIDATES.some((exit) => matchesTerminalExit(press, exit)) ||
      isWebHostKey(press, apple, { platform, browser }) ||
      (!press.altKey && key === "v" && (apple ? press.metaKey : press.ctrlKey)) ||
      (apple &&
        press.metaKey &&
        !press.ctrlKey &&
        !press.altKey &&
        !press.shiftKey &&
        key === "c") ||
      (press.shiftKey &&
        !press.altKey &&
        (press.metaKey || press.ctrlKey) &&
        /^p$/i.test(press.key))
    );
  }
  return (
    matchesTerminalExit(press, DESKTOP_TERMINAL_EXIT) ||
    (platform === "macos" && press.metaKey && !press.ctrlKey && /^[hqcv]$/i.test(press.key)) ||
    (platform !== "macos" && press.altKey && press.key === "F4")
  );
}

function protectedProgramInput(press: ShortcutPress, apple: boolean): boolean {
  return (
    !press.metaKey &&
    ((!press.ctrlKey && !press.altKey) ||
      (!press.shiftKey && press.ctrlKey && /^\p{Letter}$/u.test(press.key)) ||
      (press.altKey && (apple ? /^\P{C}$/u.test(press.key) : /^\p{Letter}$/u.test(press.key))))
  );
}

function unsafeOverride(
  press: ShortcutPress,
  binding: Binding,
  environment: ShortcutBindingEnvironment,
  observed?: ShortcutPress,
): BindingIssue | undefined {
  if (reservedByHost(press, environment)) return "host-reserved";
  const appleDesktop = environment.platform === "macos";
  if (
    environment.host === "desktop" &&
    binding.scope === "workbench" &&
    (desktopPageZoomAction(press, appleDesktop) ||
      (observed &&
        !isHardProtectedShortcut(observed) &&
        matchesShortcutTrigger(binding.trigger, observed) &&
        desktopPageZoomAction(observed, appleDesktop)))
  )
    return "host-reserved";
  if (
    isHardProtectedShortcut(press) ||
    (!press.metaKey && !press.ctrlKey && !press.altKey && ["Tab", "Escape"].includes(press.key)) ||
    /^(?:Alt|Control|Shift|Meta)(?:Left|Right)?$/.test(press.code)
  )
    return "protected-input";
  if (
    binding.scope === "terminal" &&
    !binding.allowProgramInput &&
    protectedProgramInput(press, environment.apple ?? environment.platform === "macos")
  )
    return "confirm-program-input";
}

function userBindings(override: ShortcutOverride): Binding[] {
  if (override.kind !== "bind") return [];
  return [override.trigger, ...(override.aliases ?? [])].map((trigger) => ({
    action: override.action,
    origin: "user",
    scope: override.scope,
    trigger,
    allowProgramInput: override.allowProgramInput,
  }));
}

function scopesOverlap(first: Binding["scope"], second: Binding["scope"]): boolean {
  return first === second || first === "application" || second === "application";
}

function windowsTabDigit(binding: Binding, environment: ShortcutBindingEnvironment) {
  if (
    environment.host === "desktop" &&
    environment.platform === "windows" &&
    binding.origin === "default" &&
    binding.trigger.kind === "character" &&
    (binding.action === "select-last-tab" || /^select-tab-[1-8]$/.test(binding.action))
  )
    return binding.trigger.key;
}

function fontUsesLayout(binding: Binding, environment: ShortcutBindingEnvironment): boolean {
  return (
    environment.host === "desktop" &&
    binding.origin === "default" &&
    binding.trigger.kind === "character" &&
    isTerminalFontShortcut(binding.action)
  );
}

function inferredDefault(
  binding: Binding,
  environment: ShortcutBindingEnvironment,
  press: ShortcutPress,
) {
  return (
    binding.trigger.kind === "character" &&
    press.key !== binding.trigger.key &&
    (Boolean(windowsTabDigit(binding, environment)) || fontUsesLayout(binding, environment))
  );
}

function observedDefaultOverlap(
  first: Binding,
  second: Binding,
  environment: ShortcutBindingEnvironment,
  observation: ShortcutObservation | undefined,
) {
  if (
    !observation ||
    observation.action !== second.action ||
    observation.layout !== environment.layout
  )
    return false;
  const { press } = observation;
  return (
    !isHardProtectedShortcut(press) &&
    inferredDefault(first, environment, press) &&
    matchesShortcutTrigger(second.trigger, press) &&
    matchesBinding(first, environment, press)
  );
}

export function resolveShortcutBindings(
  environment: ShortcutBindingEnvironment,
  supported: Iterable<ShortcutId>,
  overrides: readonly ShortcutOverride[],
  hasDefault: (action: ShortcutId) => boolean = () => true,
  observation?: ShortcutObservation,
): EffectiveShortcutBindings {
  const issues = new Map<ShortcutId, { reason: BindingIssue; conflicts: ShortcutId[] }>();
  const terminalPasses: Binding[] = [];
  const overridesByAction = new Map<ShortcutId, ShortcutOverride>();
  for (const item of overrides) {
    if (overridesByAction.has(item.action)) {
      issues.set(item.action, { reason: "conflict", conflicts: [item.action] });
    } else overridesByAction.set(item.action, item);
  }
  const candidates = Array.from(new Set(supported)).flatMap((id) => {
    if (issues.has(id)) return [];
    const override = overridesByAction.get(id);
    const defaults = hasDefault(id) ? defaultBindings(id, environment) : [];
    if (!override) return defaults;
    const custom = userBindings(override);
    const observed =
      observation?.action === id && observation.layout === environment.layout
        ? observation.press
        : undefined;
    const reason = isFixedShortcut(id, environment)
      ? "fixed"
      : !shortcutBindingScopes(id, environment).includes(override.scope)
        ? "unsupported-scope"
        : custom
            .map((binding) =>
              unsafeOverride(
                projectedShortcutPress(binding.trigger, environment.layout),
                binding,
                environment,
                observed,
              ),
            )
            .find((issue) => issue !== undefined);
    if (!reason) {
      if (override.kind === "bind" && override.keepDefault) return defaults.concat(custom);
      terminalPasses.push(...defaults.filter(({ scope }) => scope !== "workbench"));
      if (override.kind === "terminal")
        terminalPasses.push(
          ...override.triggers.map((trigger): Binding => ({
            action: id,
            scope: "terminal",
            trigger,
            origin: "terminal",
          })),
        );
      return custom;
    }
    issues.set(id, { reason, conflicts: [] });
    return [];
  });

  function conflict(id: ShortcutId, other: ShortcutId) {
    const current = issues.get(id);
    if (current?.conflicts.includes(other)) return;
    issues.set(id, { reason: "conflict", conflicts: [...(current?.conflicts ?? []), other] });
  }

  for (const [index, binding] of candidates.entries()) {
    for (const other of candidates.slice(index + 1)) {
      if (
        (binding.origin === "user" || other.origin === "user") &&
        scopesOverlap(binding.scope, other.scope) &&
        (shortcutTriggersOverlap(binding.trigger, other.trigger, environment.layout) ||
          observedDefaultOverlap(binding, other, environment, observation) ||
          observedDefaultOverlap(other, binding, environment, observation))
      ) {
        conflict(binding.action, other.action);
        conflict(other.action, binding.action);
      }
    }
    for (const pass of terminalPasses) {
      if (
        pass.origin === "terminal" &&
        scopesOverlap(binding.scope, pass.scope) &&
        (shortcutTriggersOverlap(binding.trigger, pass.trigger, environment.layout) ||
          observedDefaultOverlap(binding, pass, environment, observation))
      )
        conflict(binding.action, pass.action);
    }
  }
  // 可重绑动作没有可执行目标或遇到冲突时，已声明的终端组合交回程序。
  terminalPasses.push(
    ...candidates.filter(({ origin, scope }) => origin === "user" && scope === "terminal"),
  );
  return {
    bindings: candidates.filter(({ action }) => !issues.has(action)),
    terminalPasses,
    issues,
  };
}

export function explicitlyPassesShortcut(
  effective: EffectiveShortcutBindings,
  environment: ShortcutBindingEnvironment,
  press: ShortcutPress,
): boolean {
  if (isHardProtectedShortcut(press) || reservedByHost(press, environment)) return false;
  return effective.terminalPasses.some((binding) => {
    return matchesBinding(binding, environment, press);
  });
}

function matchesBinding(
  binding: Binding,
  environment: ShortcutBindingEnvironment,
  press: ShortcutPress,
) {
  if (
    environment.host === "web" &&
    binding.origin === "default" &&
    !isTerminalEditShortcut(binding.action)
  )
    return (
      matchWebShortcut(
        press,
        environment.apple ?? environment.platform === "macos",
        environment.layout?.get(press.code),
      ) === binding.action
    );
  const desktopDefault = environment.host === "desktop" && binding.origin === "default";
  const { trigger } = binding;
  if (desktopDefault && trigger.kind === "physical" && trigger.code.startsWith("Numpad")) {
    const name = trigger.code.slice(6);
    const key = name === "Add" ? "+" : name === "Subtract" ? "-" : name;
    if (press.key !== key) return false;
  }
  const mapped = environment.layout?.get(press.code);
  const character = windowsTabDigit(binding, environment)
    ? windowsTabCharacter(press.key, mapped)
    : fontUsesLayout(binding, environment)
      ? desktopFontCharacter(press.key, mapped, press.shiftKey)
      : press.character;
  return matchesShortcutTrigger(trigger, press, desktopDefault ? (character ?? "") : press.key);
}

export function matchEffectiveShortcut(
  effective: EffectiveShortcutBindings,
  environment: ShortcutBindingEnvironment,
  scope: BindingScope,
  press: ShortcutPress,
  canExecute: (action: ShortcutId) => boolean,
): ShortcutId | undefined {
  if (isHardProtectedShortcut(press)) return;
  if (environment.host === "web" && reservedByHost(press, environment)) return;
  if (
    scope === "terminal" &&
    effective.terminalPasses.some(
      (binding) => binding.origin === "terminal" && matchesBinding(binding, environment, press),
    )
  )
    return;
  const matches = effective.bindings.filter((binding) => {
    if (!scopesOverlap(binding.scope, scope)) return false;
    if (binding.origin === "user" && unsafeOverride(press, binding, environment)) return false;
    return matchesBinding(binding, environment, press);
  });
  // 已有显式绑定按交付字符匹配，优先于根据底键推断的默认。其余双命中仍放行。
  const explicit = matches.some(({ origin }) => origin === "user");
  const eligible = explicit
    ? matches.filter((binding) => !inferredDefault(binding, environment, press))
    : matches;
  const ids = Array.from(new Set(eligible.map(({ action }) => action)));
  if (ids.length === 1 && ids[0] !== undefined && canExecute(ids[0])) return ids[0];
}
