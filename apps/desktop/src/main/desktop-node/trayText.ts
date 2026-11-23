import { setupI18n } from "@lingui/core";

import type { Locale } from "@sigla/i18n-locales";

import type { ActivitySource } from "../../shared/executorChannel";
import { catalogs } from "../hardened-confirm/catalogs";

/** 托盘菜单文案（main 本地化，同加固确认窗的目录）。 */
export type TrayText = {
  readonly idle: string;
  readonly inUse: (source: ActivitySource | null) => string;
  readonly offline: string;
  /** 开关关着（SIGLA-2266）。 */
  readonly off: string;
  /** 没有前台调用、但有后台命令在跑（SIGLA-2266）。 */
  readonly runningBackground: (count: number) => string;
  /** 打开本机活动记录页（规格 §10.5）。 */
  readonly recentActivity: string;
  readonly stop: string;
  readonly allow: string;
  readonly trust: string;
  readonly trusted: string;
  readonly openSigla: string;
  /** 后台命令（SIGLA-2256）：分组标题（在跑时带「阻止睡眠中」）、每条「摘要 · 已运行」、停止全部。 */
  readonly backgroundHeading: string;
  readonly preventingSleep: string;
  readonly backgroundItem: (summary: string, minutes: number) => string;
  readonly stopCommand: string;
  readonly stopAllBackground: string;
};

export function trayText(locale: Locale): TrayText {
  const i18n = setupI18n({ locale, messages: { [locale]: catalogs[locale] } });
  return {
    idle: i18n._(
      /* i18n */ {
        id: "Bot is not using this computer",
        message: "Bot is not using this computer",
      },
    ),
    inUse: (source) =>
      source === null
        ? i18n._(
            /* i18n */ { id: "Bot is using this computer", message: "Bot is using this computer" },
          )
        : source.routine !== null
          ? i18n._(
              /* i18n */ {
                id: "Routine “{routine}” is using this computer",
                message: "Routine “{routine}” is using this computer",
                values: { routine: source.routine },
              },
            )
          : i18n._(
              /* i18n */ {
                id: "{source} is using this computer",
                message: "{source} is using this computer",
                values: { source: source.bot },
              },
            ),
    off: i18n._(
      /* i18n */ { id: "Bot can’t use this computer", message: "Bot can’t use this computer" },
    ),
    runningBackground: (count) =>
      i18n._(
        /* i18n */ {
          id: "{count, plural, one {Running # background command} other {Running # background commands}}",
          message:
            "{count, plural, one {Running # background command} other {Running # background commands}}",
          values: { count },
        },
      ),
    recentActivity: i18n._(/* i18n */ { id: "Recent activity…", message: "Recent activity…" }),
    offline: i18n._(/* i18n */ { id: "Not connected to Sigla", message: "Not connected to Sigla" }),
    stop: i18n._(/* i18n */ { id: "Stop", message: "Stop" }),
    allow: i18n._(
      /* i18n */ {
        id: "Allow Bot to use this computer",
        message: "Allow Bot to use this computer",
      },
    ),
    trust: i18n._(/* i18n */ { id: "Trust this computer", message: "Trust this computer" }),
    trusted: i18n._(
      /* i18n */ {
        id: "Trusted — actions run without asking",
        message: "Trusted — actions run without asking",
      },
    ),
    openSigla: i18n._(/* i18n */ { id: "Open Sigla", message: "Open Sigla" }),
    backgroundHeading: i18n._(
      /* i18n */ { id: "Background commands", message: "Background commands" },
    ),
    preventingSleep: i18n._(
      /* i18n */ {
        id: "Keeping this computer awake",
        message: "Keeping this computer awake",
      },
    ),
    backgroundItem: (summary, minutes) =>
      i18n._(
        /* i18n */ {
          id: "{summary} · {minutes} min",
          message: "{summary} · {minutes} min",
          values: { summary, minutes },
        },
      ),
    stopCommand: i18n._(/* i18n */ { id: "Stop this command", message: "Stop this command" }),
    stopAllBackground: i18n._(
      /* i18n */ {
        id: "Stop all background commands",
        message: "Stop all background commands",
      },
    ),
  };
}

/**
 * 托盘状态行（稿 `web-desktop-tray`，SIGLA-2266）：没连上 > 开关关 > 前台在用 > 后台命令在跑 > 空闲。
 * 前台在用优先；没有前台调用时有后台命令在跑就说后台命令（不写「没在用」，免得和下面的分组自相矛盾）。
 */
export function trayHeadline(
  text: TrayText,
  state: {
    readonly online: boolean;
    readonly enabled: boolean;
    readonly active: boolean;
    readonly source: ActivitySource | null;
    readonly backgroundCount: number;
  },
): string {
  if (!state.online && state.enabled) return text.offline;
  if (!state.enabled) return text.off;
  if (state.active) return text.inUse(state.source);
  if (state.backgroundCount > 0) return text.runningBackground(state.backgroundCount);
  return text.idle;
}

/** 菜单栏图标旁的标题：在用时写 Routine 名（Routine 来源）或 bot 名；不在用 = 空。 */
export function trayTitle(active: boolean, source: ActivitySource | null): string {
  if (!active || source === null) return "";
  return ` ${source.routine ?? source.bot}`;
}
