import { useWorkbench } from "../workbench/workbench-context.ts";
import {
  defaultSection,
  resolveSection,
  settingsLink,
  type SettingsSection,
} from "./settings-links.ts";

/**
 * 工作台里打开设置弹窗的链接，不传分区时打开这个壳的默认分区（桌面「通用」，浏览器「外观」）。
 * 设置叠在当前页面上，关掉就回到原处，不需要另记来处。只能在工作台里用，壳取自 WorkbenchContext。
 */
export function useSettingsLink(section?: SettingsSection) {
  const { host, localEnvironmentId } = useWorkbench();
  const shell = { host, local: localEnvironmentId !== undefined };
  return settingsLink(section ? resolveSection(section, shell) : defaultSection(shell));
}
