import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { threadCardsOf } from "@sigla/agent-tooling";

import { THREAD_CARDS } from "../../calculators/__fixtures__/threadCardRegistry";
import { SETTINGS_TARGETS } from "../../value-objects/settings/settingsTarget";
import {
  SHOW_SETTING_DESCRIPTION,
  ShowSettingInputSchema,
  showSettingOutput,
} from "./showSettingTool";

// `show_setting`（SIGLA-1934，ADR-0234 决策 3）：封闭枚举入参、结果只带卡不带 URL、描述写明何时调用。

describe("show_setting", () => {
  it("target 是封闭枚举：枚举外的值（含路由 / URL）被入参 schema 拒掉", () => {
    for (const target of SETTINGS_TARGETS) {
      expect(ShowSettingInputSchema.safeParse({ target }).success).toBe(true);
    }
    for (const bad of [
      { target: "devices" },
      { target: "/bot-models" },
      {},
      { target: "bot", href: "x" },
    ]) {
      expect(ShowSettingInputSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("「问怎么换模型 key」⇒ bot.models 卡：结果只带 kind + target，壳解码出同一张卡", () => {
    // 描述钉住触发场景：用户问怎么改 / 去哪改，或模型 key 失效等先要用户去改设置的情形；不代替用户改
    expect(SHOW_SETTING_DESCRIPTION).toContain("how or where to change a setting");
    expect(SHOW_SETTING_DESCRIPTION).toContain("a model API key no longer works");
    expect(SHOW_SETTING_DESCRIPTION).toContain("you cannot change settings for the user");
    expect(ShowSettingInputSchema.shape.target.description).toContain(
      '"bot.models": AI models and your own API keys',
    );

    const output = showSettingOutput(ShowSettingInputSchema.parse({ target: "bot.models" }));
    expect(output.cards).toEqual([{ kind: "core.settings", target: "bot.models" }]);
    expect(JSON.stringify(output)).not.toMatch(/https?:|\/bot-models|\/settings\//);

    const message = {
      id: "m",
      role: "assistant",
      parts: [
        {
          type: "tool-show_setting",
          toolCallId: "c1",
          state: "output-available",
          input: { target: "bot.models" },
          output,
        },
      ],
    } as UIMessage;
    expect(threadCardsOf(message, THREAD_CARDS)).toEqual([
      { kind: "core.settings", target: "bot.models" },
    ]);
  });
});
