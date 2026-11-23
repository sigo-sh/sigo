import { describe, expect, it } from "vitest";

import { PresetProviderSchema } from "@sigla/agent-tooling";

import {
  isCatalogModel,
  isProviderEnabled,
  MODEL_CATALOG,
  modelContextWindow,
  modelReasoningEffort,
  OFFERED_MODEL_CATALOG,
  providerCatalog,
  providerHosts,
  providerKeyHost,
  providerTopUpHost,
  providerTopUpUrl,
  summaryModelIdOf,
} from "./modelCatalog";

describe("MODEL_CATALOG", () => {
  it("恰好覆盖预设服务商全集（不含自定义端点），每家至少 1 个模型、缺省对话模型在名单里、id 不重复", () => {
    expect(MODEL_CATALOG.map((entry) => entry.provider).sort()).toEqual(
      [...PresetProviderSchema.options].sort(),
    );
    for (const entry of MODEL_CATALOG) {
      const ids = entry.models.map((model) => model.id);
      expect(ids.length).toBeGreaterThanOrEqual(1);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids).toContain(entry.defaultChatModel);
      expect(entry.keyPageUrl).toMatch(/^https:\/\//);
    }
  });

  it("静态价格表覆盖白名单全部模型，单价是非负十进制字符串（用量页的「约」花费，SIGLA-1665）", () => {
    for (const model of MODEL_CATALOG.filter((entry) => entry.billing === "metered").flatMap(
      (entry) => entry.models,
    )) {
      expect(model.pricing, model.id).not.toBeNull();
      for (const price of Object.values(model.pricing ?? {}))
        expect(price).toMatch(/^\d+(\.\d+)?$/);
    }
  });

  it("每个模型都有上下文窗口（token 数，延迟加载阈值用，ADR-0221 §5）；名单外的模型 → null", () => {
    for (const model of MODEL_CATALOG.flatMap((entry) => entry.models)) {
      expect(Number.isInteger(model.contextWindow) && model.contextWindow > 0, model.id).toBe(true);
    }
    expect(modelContextWindow("deepseek", "deepseek-v4-pro")).toBe(1_000_000);
    expect(modelContextWindow("deepseek", "some-retired-model")).toBeNull();
    expect(modelContextWindow("openrouter", "deepseek-v4-pro")).toBeNull();
  });

  it("isCatalogModel 按 provider 判：同名模型换 provider 不算", () => {
    expect(isCatalogModel("anthropic", "claude-sonnet-5-5")).toBe(true);
    expect(isCatalogModel("openrouter", "claude-sonnet-5-5")).toBe(false);
    expect(providerCatalog("openrouter").label).toBe("OpenRouter");
  });
});

describe("预设服务商目录（ADR-0241 §3、§6）", () => {
  it("六家的协议与区域地址按 spike 结论", () => {
    const shape = Object.fromEntries(
      MODEL_CATALOG.map((entry) => [
        entry.provider,
        [entry.protocol, entry.endpoints.map((endpoint) => endpoint.region)],
      ]),
    );
    expect(shape).toEqual({
      anthropic: ["anthropic-messages", [null]],
      openai: ["openai-responses", [null]],
      deepseek: ["deepseek", [null]],
      openrouter: ["openrouter", [null]],
      kimi: ["chat-completions", ["intl", "cn"]],
      glm: ["chat-completions", ["intl", "cn"]],
      opencode_go: ["chat-completions", [null]],
    });
    expect(providerCatalog("kimi").endpoints.map((endpoint) => endpoint.baseUrl)).toEqual([
      "https://api.moonshot.ai/v1",
      "https://api.moonshot.cn/v1",
    ]);
    expect(providerCatalog("glm").endpoints.map((endpoint) => endpoint.baseUrl)).toEqual([
      "https://api.z.ai/api/paas/v4",
      "https://open.bigmodel.cn/api/paas/v4",
    ]);
  });

  it("白名单按 SIGLA-1987：Kimi 只有 k3.1-pro，GLM 是 5.3 与 5.3 Flash", () => {
    expect(providerCatalog("kimi").models.map((model) => model.id)).toEqual(["kimi-k3.1-pro"]);
    expect(providerCatalog("glm").models.map((model) => model.id)).toEqual([
      "glm-5.3",
      "glm-5.3-flash",
    ]);
  });

  it("只有 Kimi 显示识别出的区域（GLM 判断不出 key 的归属）", () => {
    expect(
      MODEL_CATALOG.filter((entry) => entry.displaysRegion).map((entry) => entry.provider),
    ).toEqual(["kimi"]);
  });

  it("上限提示与余额能力按 SIGLA-1987 §5", () => {
    const hints = Object.fromEntries(
      MODEL_CATALOG.map((entry) => [entry.provider, [entry.spendLimit, entry.balance]]),
    );
    expect(hints).toEqual({
      anthropic: ["per_workspace", "console"],
      openai: ["per_project_hard", "console"],
      deepseek: ["none", "api"],
      openrouter: ["per_key", "api"],
      kimi: ["project_budget", "api"],
      glm: ["none", "console"],
      opencode_go: ["none", "console"],
    });
  });
});

describe("订阅套餐（ADR-0287）", () => {
  it("每个条目都声明 billing；只有 opencode_go 是 subscription", () => {
    for (const entry of MODEL_CATALOG) expect(["metered", "subscription"]).toContain(entry.billing);
    expect(
      MODEL_CATALOG.filter((entry) => entry.billing === "subscription").map((e) => e.provider),
    ).toEqual(["opencode_go"]);
  });

  it("opencode_go：Base URL、白名单、缺省对话槽与摘要模型、套餐模型静态价为 null", () => {
    const entry = providerCatalog("opencode_go");
    expect(entry.endpoints.map((endpoint) => endpoint.baseUrl)).toEqual([
      "https://opencode.ai/inference/go/openai/v1",
    ]);
    expect(entry.models.map((model) => model.id)).toEqual([
      "glm-5.3",
      "kimi-k3",
      "deepseek-v4-pro",
      "deepseek-v4.1-flash",
    ]);
    expect(entry.defaultChatModel).toBe("deepseek-v4-pro");
    expect(entry.summaryModelId).toBe("deepseek-v4.1-flash");
    for (const model of entry.models) expect(model.pricing, model.id).toBeNull();
  });

  it("推理档按模型声明：Go 的 kimi-k3 不传、glm-5.3 传 low；原 Kimi / GLM 条目取值不变", () => {
    expect(modelReasoningEffort("opencode_go", "kimi-k3")).toBeNull();
    expect(modelReasoningEffort("opencode_go", "glm-5.3")).toBe("low");
    expect(modelReasoningEffort("opencode_go", "deepseek-v4-pro")).toBeNull();
    expect(modelReasoningEffort("kimi", "kimi-k3.1-pro")).toBe("low");
    expect(modelReasoningEffort("glm", "glm-5.3")).toBe("low");
    expect(modelReasoningEffort("glm", "glm-5.3-flash")).toBe("low");
    expect(modelReasoningEffort("deepseek", "deepseek-v4-pro")).toBeNull();
  });
});

describe("摘要模型（ADR-0242 §8）", () => {
  it("只有 DeepSeek 与 OpenCode Go 配了摘要模型（校准只认 DeepSeek）；其余 provider 与自定义端点没有，退回对话槽", () => {
    expect(summaryModelIdOf("deepseek")).toBe("deepseek-flash");
    expect(summaryModelIdOf("opencode_go")).toBe("deepseek-v4.1-flash");
    for (const provider of [
      "anthropic",
      "openai",
      "openrouter",
      "kimi",
      "glm",
      "custom",
    ] as const) {
      expect(summaryModelIdOf(provider)).toBeNull();
    }
  });

  it("配了的摘要模型一定在同一家的白名单里（带静态价才扣得了账）", () => {
    for (const entry of MODEL_CATALOG) {
      if (entry.summaryModelId === null) continue;
      expect(isCatalogModel(entry.provider, entry.summaryModelId)).toBe(true);
    }
  });
});

describe("provider 开关（SIGLA-1666 / SIGLA-1670；OpenAI、Anthropic 免实测开放）", () => {
  it("客户端名单只含已开放的 provider，按目录顺序（Anthropic、OpenAI 在最前）；其余 provider 的名单与价格表仍在 MODEL_CATALOG", () => {
    expect(OFFERED_MODEL_CATALOG.map((entry) => entry.provider)).toEqual([
      "anthropic",
      "openai",
      "openrouter",
      "deepseek",
      "kimi",
      "opencode_go",
    ]);
    expect(isProviderEnabled("deepseek")).toBe(true);
    expect(isProviderEnabled("glm")).toBe(false);
    expect(isProviderEnabled("anthropic")).toBe(true);
    expect(isProviderEnabled("openai")).toBe(true);
    expect(providerCatalog("glm").models.length).toBeGreaterThan(0);
  });
});

describe("providerHosts：key 只会发往这些域名", () => {
  it("分区的服务商列出两区域名，不带路径", () => {
    expect(providerHosts("kimi")).toEqual(["api.moonshot.ai", "api.moonshot.cn"]);
    expect(providerHosts("glm")).toEqual(["api.z.ai", "open.bigmodel.cn"]);
  });

  it("不分区的服务商只有一个", () => {
    expect(providerHosts("deepseek")).toEqual(["api.deepseek.com"]);
    expect(providerHosts("openrouter")).toEqual(["openrouter.ai"]);
  });
});

describe("providerKeyHost：取 key 页的域名", () => {
  it("取自 keyPageUrl", () => {
    expect(providerKeyHost("deepseek")).toBe("platform.deepseek.com");
    expect(providerKeyHost("glm")).toBe("z.ai");
  });
});

describe("充值页（SIGLA-1995）", () => {
  it("每家都有 https 充值页；DeepSeek 落在 top_up，不是取 key 页", () => {
    for (const entry of MODEL_CATALOG) expect(entry.topUpUrl).toMatch(/^https:\/\//);
    expect(providerTopUpUrl("deepseek", null)).toBe("https://platform.deepseek.com/top_up");
    expect(providerTopUpUrl("deepseek", null)).not.toBe(providerCatalog("deepseek").keyPageUrl);
  });

  it("分区服务商按区域取：中国区用自己的地址，没给中国区地址的沿用默认", () => {
    expect(providerTopUpUrl("kimi", "intl")).toBe("https://platform.kimi.ai");
    expect(providerTopUpUrl("kimi", "cn")).toBe("https://platform.kimi.com");
    expect(providerTopUpUrl("glm", "cn")).toBe("https://open.bigmodel.cn");
    expect(providerTopUpUrl("glm", null)).toBe("https://z.ai/manage-apikey/billing");
    expect(providerTopUpUrl("anthropic", "cn")).toBe(
      "https://platform.claude.com/settings/billing",
    );
  });

  it("域名取自充值页", () => {
    expect(providerTopUpHost("kimi", "cn")).toBe("platform.kimi.com");
    expect(providerTopUpHost("openrouter", null)).toBe("openrouter.ai");
  });
});
