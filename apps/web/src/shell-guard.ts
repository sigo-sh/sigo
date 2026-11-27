import { redirect } from "@tanstack/react-router";

import {
  settingsSectionSchema,
  type SettingsSearch,
  type SettingsSection,
} from "./features/settings/settings-links.ts";

// 壳守卫（ADR-0011）：有些页面只属于一个壳。桌面和浏览器各有一套入口，访问对方的页面时
// 按下表重定向到等价页面，不在页面里再判断壳。
//
// | 页面                         | 桌面                | 浏览器                  |
// | ---------------------------- | ------------------- | ----------------------- |
// | `/settings/general`          | 本页                | `/settings/appearance`  |
// | `/settings/appearance`       | 本页                | 本页                    |
// | `/settings/account`          | 本页                | `/devices`              |
// | `/settings/<未知分区>`       | `/settings/general` | `/settings/appearance`  |
// | `/devices`                   | `/settings/account` | 本页                    |
// | `/login`、`/device`          | `/settings/account` | 本页                    |
//
// 桌面在设置里登录，没有登录页；设备码确认只在浏览器。

export type Shell = "desktop" | "browser";

/** 守卫要判断的页面。 */
export type ShellPage =
  | { page: "settings"; section: string }
  | { page: "devices" }
  | { page: "login" }
  | { page: "device" };

/** 这个壳该去哪：`here` 留在原页，其余是等价页面。 */
export type ShellPlace =
  | { kind: "here" }
  | { kind: "settings"; section: SettingsSection }
  | { kind: "devices" };

/** 各壳设置的默认分区：桌面「通用」，浏览器「外观」。 */
export function defaultSection(shell: Shell): SettingsSection {
  return shell === "desktop" ? "general" : "appearance";
}

/** 某个壳打开某个页面时的去向（纯函数，便于单测）。 */
export function placeFor(shell: Shell, target: ShellPage): ShellPlace {
  const desktop = shell === "desktop";
  switch (target.page) {
    case "settings": {
      const parsed = settingsSectionSchema.safeParse(target.section);
      if (!parsed.success) return { kind: "settings", section: defaultSection(shell) };
      if (desktop || parsed.data === "appearance") return { kind: "here" };
      return parsed.data === "general"
        ? { kind: "settings", section: "appearance" }
        : { kind: "devices" };
    }
    case "devices":
      return desktop ? { kind: "settings", section: "account" } : { kind: "here" };
    case "login":
    case "device":
      return desktop ? { kind: "settings", section: "account" } : { kind: "here" };
  }
}

/** 在 `beforeLoad` 里调用：该去别处时抛出 redirect（replace，不留历史记录），留在本页时什么都不做。 */
export function enforceShell(shell: Shell, target: ShellPage, search: SettingsSearch = {}): void {
  const place = placeFor(shell, target);
  if (place.kind === "settings")
    throw redirect({
      to: "/settings/$section",
      params: { section: place.section },
      search,
      replace: true,
    });
  if (place.kind === "devices") throw redirect({ to: "/devices", search, replace: true });
}
