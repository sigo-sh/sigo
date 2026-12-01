import {
  captureShortcutTrigger,
  desktopPageZoomAction,
  DESKTOP_TERMINAL_EXIT,
  matchesTerminalExit,
  explicitlyPassesShortcut,
  isWebHostKey,
  isTerminalViewShortcut,
  matchEffectiveShortcut,
  SHORTCUT_ACTIONS,
  shortcutTriggerLabel,
} from "@sigo/keymap";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { Button, Card, CardContent, NativeSelect, NativeSelectOption } from "../../ui/index.ts";
import { isKeyboardLayoutPending, semanticCharacter } from "../workbench/keyboard-layout.ts";
import {
  isComposingKey,
  shortcutAvailableNow,
  useShortcutConfiguration,
} from "../workbench/shortcuts.ts";
import { useTerminalKeyboardCalibration } from "./terminal-keyboard-preferences.ts";
import {
  isDesktopMacBrowser,
  webShortcutImpact,
  webShortcutImpacts,
} from "./web-shortcut-impact.ts";

type Context = "terminal" | "output" | "workbench";

export function ShortcutDiagnostic() {
  const [open, setOpen] = useState(false);
  const [context, setContext] = useState<Context>("terminal");
  const [focused, setFocused] = useState(false);
  const [result, setResult] = useState<string>();
  const area = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const stopCapture = useRef<() => void>(() => {});
  const configuration = useShortcutConfiguration();
  const calibration = useTerminalKeyboardCalibration();
  const desktopMac = isDesktopMacBrowser(
    configuration.environment,
    navigator.platform,
    navigator.maxTouchPoints,
  );

  useLayoutEffect(() => {
    if (open) area.current?.focus();
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      opener.current?.focus();
    }
  }, [open]);
  const inspect = useEffectEvent((event: KeyboardEvent) => {
    if (
      !open ||
      event.target !== area.current ||
      event.target !== document.activeElement ||
      !document.hasFocus() ||
      document.hidden ||
      event.repeat ||
      !event.cancelable ||
      isComposingKey(event) ||
      event.getModifierState("AltGraph") ||
      (event.key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey) ||
      (!event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        ["Enter", "Escape", " "].includes(event.key))
    )
      return;
    const press = {
      key: event.key,
      code: event.code,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      isComposing: event.isComposing,
      altGraph: event.getModifierState("AltGraph"),
      character:
        configuration.environment.host === "desktop" &&
        configuration.environment.platform !== "other"
          ? semanticCharacter(
              configuration.environment.layout,
              event,
              configuration.environment.platform,
            )
          : undefined,
    };
    const trigger = captureShortcutTrigger("character", press);
    if (!trigger) return;
    event.preventDefault();
    event.stopPropagation();
    const { environment, effective } = configuration;
    const scope = context === "workbench" ? "workbench" : "terminal";
    const zoom =
      environment.host === "desktop" &&
      context === "workbench" &&
      desktopPageZoomAction(press, environment.apple ?? environment.platform === "macos");
    const host =
      environment.host === "web" &&
      isWebHostKey(press, environment.apple ?? false, {
        platform: environment.platform,
        browser: environment.browser ?? "other",
      });
    const match = (available: boolean) => {
      const canMatch = (id: Parameters<typeof shortcutAvailableNow>[0]) =>
        !available || shortcutAvailableNow(id);
      if (context !== "output")
        return matchEffectiveShortcut(effective, environment, scope, press, canMatch);
      if (environment.host !== "desktop") return undefined;
      return (
        matchEffectiveShortcut(effective, environment, "workbench", press, canMatch) ??
        matchEffectiveShortcut(
          effective,
          environment,
          "terminal",
          press,
          (id) => isTerminalViewShortcut(id) && canMatch(id),
        )
      );
    };
    const action = match(true) ?? match(false);
    const browserAction = webShortcutImpact(environment, press, desktopMac);
    const exit =
      environment.host === "desktop"
        ? DESKTOP_TERMINAL_EXIT
        : calibration === "F9" || calibration === "F12"
          ? calibration
          : undefined;
    const terminalExit =
      context === "terminal" && exit !== undefined && matchesTerminalExit(press, exit);
    const clipboard =
      !press.altKey &&
      !press.shiftKey &&
      (environment.apple ? press.metaKey && !press.ctrlKey : press.ctrlKey && !press.metaKey) &&
      (press.key.toLowerCase() === "v" || (environment.apple && press.key.toLowerCase() === "c"));
    const passedToTerminal =
      scope === "terminal" && explicitlyPassesShortcut(effective, environment, press);
    const browserFallback = context !== "terminal" && browserAction;
    const owner = terminalExit
      ? "终端：返回输出区"
      : zoom || host || clipboard
        ? "宿主处理"
        : browserFallback
          ? `宿主：${browserFallback}`
          : action
            ? `应用：${SHORTCUT_ACTIONS[action][0]} · ${shortcutAvailableNow(action) ? "当前可执行" : "当前不可用；未消费，后续归属未确认"}`
            : passedToTerminal
              ? "交给终端"
              : "未匹配，归属未确认";
    const layout = isKeyboardLayoutPending() || !environment.layout ? " · 键盘布局未确认" : "";
    const contextLabel =
      context === "terminal" ? "终端输入" : context === "output" ? "终端输出" : "工作台";
    const ordinaryCharacter =
      trigger.kind === "character" && !event.ctrlKey && !event.altKey && !event.metaKey;
    const label = ordinaryCharacter
      ? "普通字符"
      : shortcutTriggerLabel(trigger, environment.apple ?? false);
    setResult(`${label} · ${contextLabel} · ${owner}${layout}`);
  });
  useLayoutEffect(() => {
    if (!open || !focused) return;
    stopCapture.current();
    const onKeyDown = (event: KeyboardEvent) => inspect(event);
    const stop = () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", interrupted);
      document.removeEventListener("visibilitychange", visibilityChanged);
      stopCapture.current = () => {};
    };
    const interrupted = () => {
      stop();
      setResult(undefined);
      setFocused(false);
      setOpen(false);
    };
    const visibilityChanged = () => {
      if (document.hidden) interrupted();
    };
    stopCapture.current = stop;
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", interrupted);
    document.addEventListener("visibilitychange", visibilityChanged);
    return stop;
  }, [open, focused]);

  function endCapture() {
    stopCapture.current();
    setFocused(false);
    setResult(undefined);
  }

  return (
    <Card>
      <CardContent>
        <section aria-label="快捷键诊断" className="flex flex-col gap-3">
          <h2 className="m-0 text-body font-semibold">试按快捷键</h2>
          <p className="m-0 text-body-sm text-fg-muted">
            只显示当前一次试按，失焦后清空。未收到，可能由系统或浏览器处理。
          </p>
          {configuration.environment.host === "web" && (
            <p className="m-0 text-body-sm text-fg-muted">
              终端输入焦点内，可执行的应用动作可能覆盖浏览器操作：
              {webShortcutImpacts(configuration.environment, desktopMac).map(
                ({ chord, action, browserAction }) =>
                  `${chord} ${SHORTCUT_ACTIONS[action][0]}可能覆盖${browserAction}；`,
              )}
              焦点外保留浏览器行为；标签页、窗口、地址栏、缩放、开发工具、打印和系统快捷键由宿主管理。编辑绑定前请检查作用域和冲突提示。
            </p>
          )}
          {!open ? (
            <Button ref={opener} type="button" variant="outline" onClick={() => setOpen(true)}>
              试按快捷键
            </Button>
          ) : (
            <>
              <label htmlFor="shortcut-diagnostic-context">预览上下文</label>
              <NativeSelect
                id="shortcut-diagnostic-context"
                value={context}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === "terminal" || value === "output" || value === "workbench")
                    setContext(value);
                  setResult(undefined);
                }}
              >
                <NativeSelectOption value="terminal">终端输入</NativeSelectOption>
                <NativeSelectOption value="output">终端输出</NativeSelectOption>
                <NativeSelectOption value="workbench">工作台</NativeSelectOption>
              </NativeSelect>
              <Button
                ref={area}
                type="button"
                variant="outline"
                data-shortcut-diagnostic-active
                onFocus={() => setFocused(true)}
                onBlur={endCapture}
              >
                试按区域
              </Button>
              {result && (
                <p role="status" className="m-0 text-body-sm">
                  {result}
                </p>
              )}
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  restoreFocus.current = true;
                  endCapture();
                  setOpen(false);
                }}
              >
                关闭试按
              </Button>
            </>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
