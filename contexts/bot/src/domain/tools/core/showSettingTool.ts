import { z } from "zod";

import {
  SETTINGS_TARGETS,
  type SettingsCardWire,
  type SettingsTarget,
} from "../../value-objects/settings/settingsTarget";

// `show_setting`（ADR-0234 决策 3，SIGLA-1934）：只读、无副作用、不建审批——给用户一张「打开设置」卡，点了跳到那一项。只带封闭的
// `target`，不带 URL（路由归壳）。它不改任何设置，也不能拿来代替用户去改。

export const ShowSettingInputSchema = z.strictObject({
  target: z
    .enum(SETTINGS_TARGETS)
    .describe(
      'Which setting to open. "settings": the settings home. "account": account and wallet. "security": security and privacy. "general": appearance, language and other app preferences. "trading": trading preferences. "bot": this bot\'s settings overview. "bot.trading": letting bots trade (trading authorization). "bot.models": AI models and your own API keys. "bot.usage": usage and daily allowance. "bot.profile": what bots remember about the user.',
    ),
});
export type ShowSettingInput = z.output<typeof ShowSettingInputSchema>;

export const SHOW_SETTING_DESCRIPTION =
  "Show the user a card that opens one of their settings. Use it when the user asks how or where to change a setting, or when your answer depends on the user changing a setting first (for example trading is not authorized, a model API key no longer works, or the usage allowance has run out). It only shows the card: it changes nothing, and you cannot change settings for the user.";

export interface ShowSettingOutput {
  readonly target: SettingsTarget;
  readonly cards: readonly [SettingsCardWire];
  readonly message: string;
}

export function showSettingOutput(input: ShowSettingInput): ShowSettingOutput {
  return {
    target: input.target,
    cards: [{ kind: "core.settings", target: input.target }],
    message:
      "The user now sees a card that opens this setting. Tell them what to change there; nothing has been changed.",
  };
}
