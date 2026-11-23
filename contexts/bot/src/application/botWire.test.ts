import { describe, expect, it } from "vitest";

import type { Run } from "../domain/entities/run";
import { toRunView } from "./botWire";

const GO_RUN: Run = {
  runId: "run-1",
  botId: "bot-1",
  source: "user",
  entry: "app",
  routineId: null,
  status: "succeeded",
  failureReason: null,
  startedAt: "2026-11-17T15:31:23.357Z",
  finishedAt: "2026-11-17T15:31:31.000Z",
  modelSlot: "chat",
  modelAccess: "byok",
  provider: "opencode_go",
  modelId: "deepseek-v4.1-flash",
  modelOrigin: "preset",
  inputTokens: 27546,
  outputTokens: 112,
  cachedTokens: 27008,
  maxCallInputTokens: 14000,
  contextStartTokens: 13000,
  costEstimateUsd: null,
  planAllowanceUsd: "0.00013735",
  toolCallCount: 1,
  searchCount: 0,
  readUntrusted: false,
  tainted: false,
  taintSources: [],
  customContext: false,
  loadedSkills: [],
  hits: null,
  delivery: null,
  firstMessageId: null,
  lastMessageId: null,
  operationId: null,
};

describe("toRunView", () => {
  it("BYOK 的 OpenCode Go Run：带 provider / 模型 id 与占套餐额度（ADR-0287 §8）", () => {
    expect(toRunView(GO_RUN)).toMatchObject({
      provider: "opencode_go",
      modelId: "deepseek-v4.1-flash",
      planAllowanceUsd: "0.00013735",
    });
  });

  it("托管 Run：库里即使记了占套餐额度（SIG-40 前写下的 Go 行）也不上 wire，免得免费档看到「占套餐额度」（ADR-0239 §3）", () => {
    const hosted: Run = { ...GO_RUN, modelAccess: "hosted", costEstimateUsd: "0.000126" };
    expect(toRunView(hosted)).toMatchObject({
      provider: null,
      modelId: null,
      costEstimateUsd: null,
      planAllowanceUsd: null,
    });
  });
});
