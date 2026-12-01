import { z } from "zod";

// 设置是叠在当前页面上的弹窗，地址由根路由 search 里的 `settings=<分区>` 表达：
// 打开、切分区、关闭都只改这一个参数，路径和其余 search（`service`、空间、终端）原样保留，
// 刷新、复制地址和前进后退都回到同一个分区，关掉就回到打开前的页面。

/** 设置分区：`general` 只在有本机环境连接时出现（桌面、本机浏览器），其余各壳都有。 */
export const settingsSectionSchema = z.enum(["general", "appearance", "keyboard", "account"]);
export type SettingsSection = z.infer<typeof settingsSectionSchema>;

/** 根路由 search 的 `settings`：非法分区丢掉，弹窗不打开。 */
export const settingsParamSchema = settingsSectionSchema.optional().catch(undefined);

/** 某个壳能看到的分区，顺序即导航顺序。 */
export function settingsSections(local: boolean): readonly SettingsSection[] {
  return local
    ? ["general", "appearance", "keyboard", "account"]
    : ["appearance", "keyboard", "account"];
}

/** 这个壳：有没有原生壳（Host，桌面）、有没有本机环境连接（桌面、本机浏览器）。 */
export interface ShellTraits {
  readonly host: boolean;
  readonly local: boolean;
}

/** 打开设置时的默认分区：桌面「通用」，浏览器（含本机浏览器）「外观」。 */
export function defaultSection(shell: ShellTraits): SettingsSection {
  return shell.host ? "general" : "appearance";
}

/** 请求的分区不属于这个壳时回落到默认分区。 */
export function resolveSection(requested: SettingsSection, shell: ShellTraits): SettingsSection {
  return settingsSections(shell.local).includes(requested) ? requested : defaultSection(shell);
}

/**
 * 在当前页面上打开（或切到）某个设置分区。`replace` 用于弹窗内切分区：后退直接关掉弹窗，
 * 不在分区之间来回。
 */
export function settingsLink(section: SettingsSection, replace = false) {
  return {
    to: ".",
    state: true,
    search: (previous: Record<string, unknown>) => ({ ...previous, settings: section }),
    ...(replace && { replace: true }),
  } as const;
}

/** 关闭设置弹窗：去掉 `settings`，留在原页面。 */
export function closeSettingsLink(replace = false) {
  return {
    to: ".",
    state: true,
    ...(replace && { replace: true }),
    search: ({ settings: _closed, ...rest }: Record<string, unknown>) => rest,
  } as const;
}
