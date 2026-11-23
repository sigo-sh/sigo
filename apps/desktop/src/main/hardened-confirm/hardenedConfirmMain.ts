import { app, type MenuItemConstructorOptions } from "electron";

import { isSupportedLocale, type Locale } from "@sigla/i18n-locales";

import { pickInitialLocale } from "../initialLocale";
import { loadShellState } from "../shellStateStore";
import { appendUserDataLog } from "../userDataFiles";
import { renderConfirmScreen } from "./confirmText";
import { createHardenedConfirm, type ActionContent, type HardenedConfirm } from "./hardenedConfirm";
import { loadHardenedConfirmAddon } from "./nativeAddon";

/** 确认窗 / 托盘跟随用户在 App 里选的语言（上次路由的 locale 段），取不到用系统语言。 */
export function currentLocale(): Locale {
  const segment = loadShellState().lastRoute?.split("/")[1];
  return isSupportedLocale(segment)
    ? segment
    : pickInitialLocale(app.getPreferredSystemLanguages());
}

/**
 * 装配加固确认窗（ADR-0275）。动作确认由桌面节点（`desktop-node/desktopNodeMain.ts`）调 `confirmAction`；
 * 「信任已打开」交给调用方落盘；拦截信号记进本机 `security.log`（不进事故待上报队列：
 * 读屏 / 远程桌面也会触发，ADR-0275 §7 只算拦截）。
 */
export function installHardenedConfirm({
  onTrustGranted,
  onInputRejected,
}: {
  onTrustGranted: (origin: "renderer" | "tray" | "action") => void;
  /** 拦截信号额外上报（零内容遥测，SIGLA-2260）：main 没有 DO 连接，由桌面节点转执行器发。 */
  onInputRejected?: (signal: Readonly<Record<string, unknown>>) => void;
}): HardenedConfirm {
  const native = loadHardenedConfirmAddon();
  return createHardenedConfirm({
    addon: native?.addon ?? null,
    subscribe: (handler) => native?.subscribe(handler),
    render: (screen) => renderConfirmScreen(currentLocale(), screen),
    onTrustGranted,
    onInputRejected: (signal) => {
      appendUserDataLog(
        "security.log",
        `${new Date().toISOString()} confirm_input_rejected ${JSON.stringify(signal)}`,
      );
      onInputRejected?.(signal);
    },
    now: () => Date.now(),
  });
}

const DEBUG_ACTION: ActionContent = {
  botName: "Debug Bot",
  userIntent: "Clean up the old build folders in my project",
  category: "command",
  fields: [
    { kind: "command", value: "rm -rf ./dist ./out" },
    { kind: "cwd", value: "~/repos/demo" },
  ],
  tainted: true,
  background: false,
};

/**
 * 开发期调试入口（菜单 Debug）：弹出三种内容区，结论打到控制台与 userData `confirm-probe.log`。
 * 只在未打包，或构建期 `SIGLA_DESKTOP_CONFIRM_PROBE=1` 出的实测包（S14）里出现；发版包不带。
 */
export function hardenedConfirmDebugMenu(confirm: HardenedConfirm): MenuItemConstructorOptions[] {
  let sequence = 0;
  const log = (line: string) => {
    console.warn(`[hardened-confirm] ${line}`);
    appendUserDataLog("confirm-probe.log", `${new Date().toISOString()} ${line}`);
  };
  const action = (background = false) => {
    const requestId = `debug-${++sequence}`;
    void confirm
      .confirmAction({
        requestId,
        action: { ...DEBUG_ACTION, background },
        expiresAt: Date.now() + 5 * 60_000,
      })
      .then((verdict) => log(`action ${requestId} → ${verdict}`))
      .catch((error: unknown) => log(`action ${requestId} failed: ${String(error)}`));
  };
  return [
    { label: "Hardened confirm: action", click: () => action() },
    { label: "Hardened confirm: background command", click: () => action(true) },
    {
      label: "Hardened confirm: trust (as renderer request)",
      click: () => confirm.requestTrust("renderer"),
    },
    {
      label: "Hardened confirm: add approval phone",
      click: () => {
        const requestId = `debug-${++sequence}`;
        void confirm
          .confirmAddApprover({
            requestId,
            deviceName: "Debug iPhone",
            expiresAt: Date.now() + 2 * 60_000,
          })
          .then((verdict) => log(`add_approver ${requestId} → ${verdict}`))
          .catch((error: unknown) => log(`add_approver ${requestId} failed: ${String(error)}`));
      },
    },
    {
      label: "Hardened confirm: queue of 3",
      click: () => {
        action();
        action(true);
        confirm.requestTrust("tray");
      },
    },
    { label: "Hardened confirm: stop all", click: () => confirm.stopAll() },
  ];
}

export function hardenedConfirmDebugEnabled(): boolean {
  return !app.isPackaged || __SIGLA_CONFIRM_PROBE__;
}

export function logTrustGranted(origin: string): void {
  console.warn(`[hardened-confirm] trust granted via ${origin}`);
  if (hardenedConfirmDebugEnabled())
    appendUserDataLog(
      "confirm-probe.log",
      `${new Date().toISOString()} trust granted via ${origin}`,
    );
}
