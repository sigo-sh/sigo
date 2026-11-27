import { isRelayId } from "@sigo/relay/contract";
import { z } from "zod";

import { workbenchSearchSchema } from "../workbench/workbench-links.ts";

// 设置 `/settings/$section` 与受信设备 `/devices` 的分区、search 与应用内链接。
// 进入设置前所在的工作台（电脑、空间）放在 search 里：返回按钮据此回到原处，Web 的设备页也用它定位要管理的电脑。
// `service` 由根路由的 retainSearchParams 自动带上。

/** 设置分区：`general` 只属于桌面；`account` 在桌面是「账号与设备」整页，在浏览器是 `/devices`。 */
export const settingsSectionSchema = z.enum(["general", "appearance", "account"]);
export type SettingsSection = z.infer<typeof settingsSectionSchema>;

/** 进入设置前的工作台：`computer` 是那台电脑的环境 id，`space` + `core` 是主区选中的空间。非法值丢掉。 */
export const settingsSearchSchema = workbenchSearchSchema.pick({ space: true, core: true }).extend({
  computer: z
    .string()
    .refine((value) => isRelayId(value))
    .optional()
    .catch(undefined),
});
export type SettingsSearch = z.infer<typeof settingsSearchSchema>;

/** 只保留有值的字段：search 里不留 undefined。 */
export function settingsSearch(origin: {
  computer?: string | undefined;
  space?: string | undefined;
  core?: string | undefined;
}): SettingsSearch {
  return {
    ...(origin.computer && { computer: origin.computer }),
    ...(origin.space && { space: origin.space }),
    ...(origin.core && { core: origin.core }),
  };
}

/** 某个设置分区（浏览器上 `account` 由壳守卫转到 `/devices`）。 */
export function settingsLink(section: SettingsSection, search: SettingsSearch) {
  return { to: "/settings/$section", params: { section }, search: settingsSearch(search) } as const;
}
