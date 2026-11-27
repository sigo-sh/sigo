import { useSearch } from "@tanstack/react-router";

import { useWorkbench } from "../workbench/workbench-context.ts";
import { settingsLink, settingsSearchSchema, type SettingsSection } from "./settings-links.ts";

/**
 * 工作台里去某个设置分区的链接：带上当前电脑和主区选中的空间，设置页的返回按钮据此回到原处。
 * 只能在工作台（或设置页）里用，电脑取自 WorkbenchContext。
 */
export function useSettingsLink(section: SettingsSection) {
  const { environmentId } = useWorkbench();
  const current = settingsSearchSchema.safeParse(useSearch({ strict: false }));
  return settingsLink(section, {
    ...(current.success && { space: current.data.space, core: current.data.core }),
    computer: environmentId,
  });
}
