import { useMatch, useSearch } from "@tanstack/react-router";

import { TERMINAL_ROUTE } from "../terminals/terminal-links.ts";
import { useWorkbench } from "../workbench/workbench-context.ts";
import { settingsLink, settingsSearchSchema, type SettingsSection } from "./settings-links.ts";

/**
 * 工作台里去某个设置分区的链接：带上当前电脑，以及主区选中的空间或打开的终端，设置页的返回按钮据此回到原处。
 * 只能在工作台（或设置页）里用，电脑取自 WorkbenchContext。
 */
export function useSettingsLink(section: SettingsSection) {
  const { environmentId } = useWorkbench();
  const terminal = useMatch({ from: TERMINAL_ROUTE, shouldThrow: false })?.params;
  const current = settingsSearchSchema.safeParse(useSearch({ strict: false }));
  if (terminal)
    return settingsLink(section, {
      computer: environmentId,
      core: terminal.coreId,
      terminal: terminal.terminalId,
    });
  return settingsLink(section, {
    ...(current.success && {
      space: current.data.space,
      core: current.data.core,
      terminal: current.data.terminal,
    }),
    computer: environmentId,
  });
}
