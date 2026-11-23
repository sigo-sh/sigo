import { describe, expect, it } from "vitest";

import type { BotCredential } from "../../infrastructure/client/botCredentialApi";
import {
  credentialRemoval,
  hasCustomEndpoint,
  isCredentialInUse,
  offeredProviderRows,
  parseSlotChoiceValue,
  replacementModelGroups,
  rotationModelGroup,
  slotChoiceLabel,
  slotChoiceValue,
  slotCredential,
  slotModelGroups,
  slotSwitchView,
  withSlotChoice,
} from "./modelChoice";

const credential = (
  id: string,
  provider: BotCredential["provider"] = "deepseek",
): BotCredential => ({
  id,
  provider,
  endpoint: null,
  region: null,
  keyLast4: "wxyz",
  status: "ok",
  statusChangedAt: "2026-11-05T00:00:00.000Z",
  createdAt: "2026-11-05T00:00:00.000Z",
  updatedAt: "2026-11-05T00:00:00.000Z",
  balance: null,
});

describe("slotChoiceLabel", () => {
  it("凭证在 → 目录里的模型名；凭证已不在 → 模型 id", () => {
    const choice = { credentialId: "a", modelId: "deepseek-flash" };
    expect(slotChoiceLabel([credential("a")], choice)).toBe("DeepSeek Flash");
    expect(slotChoiceLabel([], choice)).toBe("deepseek-flash");
  });
});

describe("isCredentialInUse", () => {
  const a = { credentialId: "a", modelId: "deepseek-flash" };
  const b = { credentialId: "b", modelId: "deepseek-flash" };
  it("任一槽引用即在用；没有槽 → 不在用", () => {
    expect(isCredentialInUse("a", { chat: a, check: b })).toBe(true);
    expect(isCredentialInUse("b", { chat: a, check: b })).toBe(true);
    expect(isCredentialInUse("c", { chat: a, check: b })).toBe(false);
    expect(isCredentialInUse("a", null)).toBe(false);
  });
});

describe("slotCredential", () => {
  const slots = {
    chat: { credentialId: "a", modelId: "deepseek-v4-pro" },
    check: { credentialId: "b", modelId: "deepseek-flash" },
  };

  it("每个槽找自己引用的凭证", () => {
    const list = [credential("a"), credential("b")];
    expect(slotCredential(list, slots, "chat")?.id).toBe("a");
    expect(slotCredential(list, slots, "check")?.id).toBe("b");
  });

  it("没接模型或凭证已不在 → null", () => {
    expect(slotCredential([credential("a")], null, "chat")).toBeNull();
    expect(slotCredential([credential("a")], slots, "check")).toBeNull();
  });
});

describe("credentialRemoval", () => {
  const onA = { credentialId: "a", modelId: "deepseek-v4-pro" };
  const onB = { credentialId: "b", modelId: "deepseek-flash" };

  it("只剩这一份 → last，哪怕槽正用着它", () => {
    expect(credentialRemoval("a", [credential("a")], { chat: onA, check: onA })).toEqual({
      kind: "last",
    });
  });

  it("还有别的，槽没用它 → unused", () => {
    expect(
      credentialRemoval("a", [credential("a"), credential("b")], { chat: onB, check: onB }),
    ).toEqual({ kind: "unused" });
  });

  it("还有别的，槽在用它 → in_use，列出用到它的槽", () => {
    expect(
      credentialRemoval("a", [credential("a"), credential("b")], { chat: onB, check: onA }),
    ).toEqual({ kind: "in_use", slots: ["check"] });
    expect(
      credentialRemoval("a", [credential("a"), credential("b")], { chat: onA, check: onA }),
    ).toEqual({ kind: "in_use", slots: ["chat", "check"] });
  });
});

describe("slotModelGroups", () => {
  it("按已连接的凭证分组，选项来自目录白名单", () => {
    expect(slotModelGroups([credential("a")])).toEqual([
      {
        credentialId: "a",
        provider: "deepseek",
        label: "DeepSeek",
        models: [
          { modelId: "deepseek-v4-pro", label: "DeepSeek V4 Pro" },
          { modelId: "deepseek-flash", label: "DeepSeek Flash" },
        ],
      },
    ]);
  });
});

describe("slotChoiceValue", () => {
  it("编码后能原样解回，模型 id 里的斜杠和点不受影响", () => {
    const choice = { credentialId: "a", modelId: "anthropic/claude-sonnet-5.5" };
    expect(parseSlotChoiceValue(slotChoiceValue(choice))).toEqual(choice);
  });

  it("不是编码值 → null", () => {
    expect(parseSlotChoiceValue("garbage")).toBeNull();
  });
});

describe("withSlotChoice", () => {
  it("只改选中的槽，另一个槽的凭证和模型不动", () => {
    const chat = { credentialId: "a", modelId: "deepseek-v4-pro" };
    const check = { credentialId: "b", modelId: "deepseek-flash" };
    const next = { credentialId: "c", modelId: "kimi-k3.1-pro" };
    expect(withSlotChoice({ chat, check }, "chat", next)).toEqual({ chat: next, check });
    expect(withSlotChoice({ chat, check }, "check", next)).toEqual({ chat, check: next });
  });
});

describe("offeredProviderRows", () => {
  it("只列已开放的服务商，并带上已连接的那份凭证", () => {
    const connected = credential("a");
    expect(offeredProviderRows([connected])).toEqual([
      { provider: "anthropic", label: "Anthropic", credential: null },
      { provider: "openai", label: "OpenAI", credential: null },
      { provider: "openrouter", label: "OpenRouter", credential: null },
      { provider: "deepseek", label: "DeepSeek", credential: connected },
      { provider: "kimi", label: "Kimi", credential: null },
      { provider: "opencode_go", label: "OpenCode Go", credential: null },
    ]);
    expect(offeredProviderRows([]).map((row) => row.credential)).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });
});

describe("slotSwitchView", () => {
  const onA = { credentialId: "a", modelId: "deepseek-flash" };
  const onB = { credentialId: "b", modelId: "gpt-6-luna" };
  const credentials = [credential("a"), credential("b", "openai")];

  it("目标模型、当前模型和目标服务商都按被改的槽算，另一个槽不串", () => {
    const slots = { chat: onA, check: onA };
    expect(slotSwitchView(credentials, slots, "check", { chat: onA, check: onB })).toEqual({
      model: "GPT-6 Luna",
      current: "DeepSeek Flash",
      provider: "openai",
    });
  });

  it("写成功后读回期间 slots 已是新值：按传入的槽算，不反推", () => {
    const next = { chat: onA, check: onB };
    expect(slotSwitchView(credentials, next, "check", next)?.model).toBe("GPT-6 Luna");
  });

  it("另一个槽后来变了 → null：这次切换基于旧状态，不再有意义", () => {
    const failedAgainst = { chat: onB, check: onA };
    const now = { chat: onA, check: onB };
    expect(slotSwitchView(credentials, now, "chat", failedAgainst)).toBeNull();
  });

  it("目标凭证已被断开 → null，不留说不清的旧错误", () => {
    const slots = { chat: onA, check: onA };
    expect(slotSwitchView([credential("a")], slots, "chat", { chat: onB, check: onA })).toBeNull();
  });
});

describe("replacementModelGroups", () => {
  it("只列别的凭证，不含要断开的那份", () => {
    const groups = replacementModelGroups([credential("a"), credential("b", "openai")], "a");
    expect(groups.map((group) => group.credentialId)).toEqual(["b"]);
    expect(groups[0]?.models.map((model) => model.modelId)).toEqual(["gpt-6.1-sol", "gpt-6-luna"]);
  });
});

describe("rotationModelGroup", () => {
  const on = (modelId: string, credentialId = "a") => ({ credentialId, modelId });

  it("两个槽同一个模型：它刚被新 key 拒，不再列出", () => {
    const slots = { chat: on("deepseek-v4-pro"), check: on("deepseek-v4-pro") };
    expect(rotationModelGroup(credential("a"), slots)?.models.map((m) => m.modelId)).toEqual([
      "deepseek-flash",
    ]);
  });

  it("两个槽不同模型：不知道被拒的是哪个，都列出", () => {
    const slots = { chat: on("deepseek-v4-pro"), check: on("deepseek-flash") };
    expect(rotationModelGroup(credential("a"), slots)?.models).toHaveLength(2);
  });

  it("没有槽用这份凭证：验活用的是目录默认模型，不再列出", () => {
    const slots = { chat: on("gpt-6-luna", "b"), check: on("gpt-6-luna", "b") };
    expect(rotationModelGroup(credential("a"), slots)?.models.map((m) => m.modelId)).toEqual([
      "deepseek-flash",
    ]);
  });

  it("这家没有别的模型可选 → null", () => {
    const slots = { chat: on("kimi-k3.1-pro"), check: on("kimi-k3.1-pro") };
    expect(rotationModelGroup(credential("a", "kimi"), slots)).toBeNull();
  });
});

describe("hasCustomEndpoint（SIGLA-1997）", () => {
  it("有任一自定义端点即为真，不看状态；只有预设或没有凭证为假", () => {
    expect(hasCustomEndpoint([])).toBe(false);
    expect(hasCustomEndpoint([{ provider: "deepseek" }, { provider: "kimi" }])).toBe(false);
    expect(hasCustomEndpoint([{ provider: "deepseek" }, { provider: "custom" }])).toBe(true);
  });
});
