import { redirect } from "@tanstack/react-router";

import {
  settingsSectionSchema,
  type SettingsSearch,
  type SettingsSection,
} from "../settings/settings-links.ts";

// 壳守卫（ADR-0011）：有些页面只依赖原生壳（Host）。有 Host（桌面）与没有 Host（托管 Web、本机浏览器）
// 各有一套入口，访问对方的页面时按下表重定向到等价页面，不在页面里再判断。按 Host 维度判定（ADR-0014）：
// 「账号与设备」一页读写 Host 接口，本机浏览器没有 Host，按浏览器处理；「通用」放这台电脑的本机设置
// （本机 core、Companion 状态，经本机 API），本机浏览器（有本机环境连接）也有，托管 Web 没有。
//
// | 页面                         | 有 Host（桌面）     | 没有 Host（浏览器）     |
// | ---------------------------- | ------------------- | ----------------------- |
// | `/settings/general`          | 本页                | 本机浏览器本页；托管 Web `/settings/appearance` |
// | `/settings/appearance`       | 本页                | 本页                    |
// | `/settings/account`          | 本页                | `/devices`              |
// | `/settings`、`/settings/<未知分区>` | `/settings/general` | `/settings/appearance` |
// | `/devices`                   | `/settings/account` | 本页                    |
// | `/login`、`/device`          | `/settings/account` | 本页                    |
//
// 桌面在设置里登录，没有登录页；设备码确认只在浏览器。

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

/** 设置的默认分区：有 Host「通用」，没有 Host「外观」。 */
export function defaultSection(host: boolean): SettingsSection {
  return host ? "general" : "appearance";
}

/** 有没有 Host（以及有没有本机环境连接）时打开某个页面的去向（纯函数，便于单测）。 */
export function placeFor(host: boolean, target: ShellPage, local = false): ShellPlace {
  const desktop = host;
  switch (target.page) {
    case "settings": {
      const parsed = settingsSectionSchema.safeParse(target.section);
      if (!parsed.success) return { kind: "settings", section: defaultSection(host) };
      if (desktop || parsed.data === "appearance" || (local && parsed.data === "general"))
        return { kind: "here" };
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
export function enforceShell(
  host: boolean,
  target: ShellPage,
  search: SettingsSearch = {},
  local = false,
): void {
  const place = placeFor(host, target, local);
  if (place.kind === "settings")
    throw redirect({
      to: "/settings/$section",
      params: { section: place.section },
      search,
      replace: true,
    });
  if (place.kind === "devices") throw redirect({ to: "/devices", search, replace: true });
}
