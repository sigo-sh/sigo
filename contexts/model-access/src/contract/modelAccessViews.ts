import { z } from "zod";

// apps/bot 账户面（所有者摘要 / 配额 / 用量 / 模型接入 / 云电脑 / 交易策略 / 画像 / 凭证 / 委托）的响应视图（ADR-0319，SIG-228）。
// 由 TS 编译器从领域类型生成后各存一份（契约不能 import domain）：`contractConformance.test.ts` 在 tsc 层双向守同形。响应宽进。

export const credentialViewSchema = z.object({
  id: z.string(),
  provider: z.enum([
    "anthropic",
    "openai",
    "deepseek",
    "openrouter",
    "kimi",
    "glm",
    "opencode_go",
    "custom",
  ]),
  endpoint: z
    .object({
      name: z.string(),
      baseUrl: z.string(),
      models: z.array(z.string()),
    })
    .nullable(),
  region: z.enum(["intl", "cn"]).nullable(),
  keyLast4: z.string(),
  status: z.enum(["invalid_key", "out_of_credit", "ok"]),
  statusChangedAt: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  balance: z
    .discriminatedUnion("kind", [
      z.object({
        kind: z.literal("amounts"),
        amounts: z.array(z.object({ currency: z.string(), amount: z.string() })),
      }),
      z.object({ kind: z.literal("unlimited") }),
    ])
    .nullable(),
});

export const modelSlotsSchema = z.object({
  chat: z.object({ credentialId: z.string(), modelId: z.string() }),
  check: z.object({ credentialId: z.string(), modelId: z.string() }),
});
