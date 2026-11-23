import { generateText, stepCountIs, tool } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { providerCatalog } from "../../domain/value-objects/model/modelCatalog";
import { probeModel } from "./probeModel";
import { createLanguageModel } from "./providerClient";

// OpenCode Go 真调验活（SIGLA-2337，ADR-0287）：白名单的每个模型都要过验活（带 tool 的最小请求）与一次 tool 往返。
// 默认跳过；要打真网，带上订阅 key：
//
//   BOT_TEST_OPENCODE_GO_API_KEY=<key> pnpm -F @sigla/model-access exec vitest run opencodeGo.live
//
// 每次调用占用订阅额度（单个模型 < $0.01 list cost）。打开 `ENABLED_PROVIDERS` 里的 `opencode_go` 之前必须先过这一步。
const apiKey = process.env["BOT_TEST_OPENCODE_GO_API_KEY"];

const MODELS = providerCatalog("opencode_go").models.map((model) => model.id);

describe.skipIf(apiKey === undefined || apiKey === "")("OpenCode Go 真调", () => {
  const modelOf = (modelId: string, threadId: string | null) =>
    createLanguageModel({
      provider: "opencode_go",
      region: null,
      apiKey: apiKey ?? "",
      modelId,
      transport: {},
      threadId,
    });

  it.each(MODELS)(
    "%s：验活通过（带 tool 的最小请求，一次性 session）",
    async (modelId) => {
      expect(await probeModel("opencode_go", modelOf(modelId, null))).toBeNull();
    },
    60_000,
  );

  it.each(MODELS)(
    "%s：tool 往返（调 tool、回送结果后收尾），逐步 usage 带 allowance",
    async (modelId) => {
      const result = await generateText({
        model: modelOf(modelId, "live-test-thread"),
        prompt: "Call the ping tool once, then reply with the word done.",
        tools: {
          ping: tool({
            description: "Connectivity check. Call it when asked.",
            inputSchema: z.object({}),
            execute: () => Promise.resolve({ ok: true }),
          }),
        },
        stopWhen: stepCountIs(4),
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(60_000),
      });
      expect(result.steps.flatMap((step) => step.toolCalls).length).toBeGreaterThan(0);
      const allowances = result.steps.map(
        (step) =>
          (step.usage.raw as { opencode?: { allowance?: unknown } } | undefined)?.opencode
            ?.allowance,
      );
      for (const allowance of allowances) expect(typeof allowance).toBe("number");
    },
    120_000,
  );
});
