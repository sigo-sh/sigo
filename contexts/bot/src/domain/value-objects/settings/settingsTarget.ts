// Agent 深链到设置项（ADR-0234 决策 3，SIGLA-1934）：`show_setting` 的 `target` 封闭枚举与 `core.settings` 卡的 wire / 解码。
// 单一来源：tool 入参 schema、tool 结果的卡、两壳的 `botCardHref` 都读这一份。LLM 永不产出路由——卡上只带 target，路由由每个壳
// 在唯一的映射处翻译。枚举只做加法（新值往后加）；历史线程里认不出的 target 解码失败 → 兜底卡。

export const SHOW_SETTING_TOOL = "show_setting";

/**
 * `settings` = 设置根 · `account` / `security` / `general` / `trading` = 设置页对应分组 · `bot` = 所有者 Bot 设置 ·
 * `bot.*` = Bot 设置的子项。web 的 `devices` / `agent` 两个 section 暂不暴露给 Agent。
 */
export const SETTINGS_TARGETS = [
  "settings",
  "account",
  "security",
  "general",
  "trading",
  "bot",
  "bot.trading",
  "bot.models",
  "bot.usage",
  "bot.profile",
] as const;
export type SettingsTarget = (typeof SETTINGS_TARGETS)[number];

export function isSettingsTarget(value: unknown): value is SettingsTarget {
  return typeof value === "string" && (SETTINGS_TARGETS as readonly string[]).includes(value);
}

export interface SettingsCardWire {
  readonly kind: "core.settings";
  readonly target: SettingsTarget;
}

export type SettingsCard = SettingsCardWire;

/** 坏形状 / 未知 target → null（壳退回兜底卡），不抛。 */
export function decodeSettingsCard(value: Readonly<Record<string, unknown>>): SettingsCard | null {
  const { target } = value;
  return isSettingsTarget(target) ? { kind: "core.settings", target } : null;
}
