/**
 * Settings 信息架构（ADR-0234 §2）：六个 section、四个分组。
 * 纯数据，无 JSX——路由层 beforeLoad 也要用它校验 `$section`，不能把页面组件拖进主 chunk。
 */
import { msg } from "@lingui/core/macro";

export const SETTINGS_SECTIONS = [
  "account",
  "devices",
  "security",
  "general",
  "agent",
  "trading",
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number];

export function isSettingsSection(value: string): value is SettingsSectionId {
  return (SETTINGS_SECTIONS as readonly string[]).includes(value);
}

export const SETTINGS_SECTION_TITLES = {
  account: msg`Account`,
  devices: msg`Devices`,
  security: msg`Security & privacy`,
  general: msg`General`,
  agent: msg`Bot`,
  trading: msg`Trading`,
} as const;

export const SETTINGS_GROUPS = [
  { title: msg`Account`, sections: ["account", "devices", "security"] },
  { title: msg`App`, sections: ["general"] },
  { title: msg`Agent`, sections: ["agent"] },
  { title: msg`Trading`, sections: ["trading"] },
] as const satisfies readonly { title: unknown; sections: readonly SettingsSectionId[] }[];
