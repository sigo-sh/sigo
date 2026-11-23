// 自定义端点 × 长对话（SIGLA-2025，ADR-0242 §14）：端点 Run 与看得到端点产出的 Run 落持久的端点来源位（驱逐后不丢）；端点模式按托管阈值
// 压缩；还在端点上时端点内容照常进摘要，切到预设后第一次压缩不喂旧的端点摘要、隔离端点来源 Run 的助手正文，记录记 `preset`，之后的
// Run 端点来源解除。Routine 侧（端点之后切预设，写意图进人审）在 `routineAutoTrade.integration.test.ts`。
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { EMPTY_APPROVAL_LEDGER, EMPTY_CONSTRAINT_LEDGER } from "@sigla/bot/server";
import { FAKE_PROBE_ORIGIN, fakeApiKey, readProbedRequests } from "@sigla/model-access/testing";

import { preloadDeferredTools } from "../tests/testing/loadedTools";
import {
  call,
  ChatClient,
  compactionSettled,
  compactionSnapshot,
  connectDeepSeek,
  createBot,
  deleteAllBots,
  evict,
  installKek,
  openAccess,
  ownerStub,
  recoverAfterEviction,
  runsOf,
  setContextBudget,
} from "../tests/testing/longThreadKit";
import { createOwnerStores } from "./owner/ownerStores";

const ENDPOINT = "https://llm.fake-endpoint.dev/v1";

/**
 * 托管档压得很低、BYOK 档留缺省（100K）：端点模式要是按 BYOK 判，下面几轮（约 3 万）根本到不了软阈值。硬上限放高，只走后台软触发。
 * 软阈值贴着基线（tools + system）调：SIGLA-2018 加了两个 tool（约 1K token），24K 时两轮长消息就各压一次，抬到 26K。
 */
// 软阈值随基线（system prompt + tool 定义）校准：SIGLA-2022 加画像两个 tool 后基线约 +0.7K，26K 时压完一次的上下文仍越线、同一轮连压两次
// SIGLA-2056 加实盘部署三个 tool 后基线再涨，27K / 28K 时 c2 收尾就压、压完仍越线，下一轮又压，抬到 29K
// SIGLA-2178 加一条冲突规则后基线约 +0.13K，29K 时报 no compaction #1，抬到 30K
const HOSTED_LOW = { softTokens: 30_000, hardTokens: 150_000, tailTokens: 2_000 };

/** 一条约 4K token 的用户消息（汉字 0.58 token / 字），标记放最前面：探针只留请求体第一条 user 消息的前 8,000 字。 */
function longMessage(mark: string, probe: string): string {
  return `${mark} [summary:ok] [probe:${probe}] ${"仓位价格风险杠杆止损盈亏资金费率".repeat(430)}`;
}

async function drainProbe(probe: string) {
  const requests = await readProbedRequests(probe);
  await fetch(`${FAKE_PROBE_ORIGIN}/requests?probe=${probe}`, { method: "DELETE" });
  return requests.filter((request) => !request.withTools);
}

async function useEndpointSlot(): Promise<void> {
  const added = await call("/custom-endpoints", {
    method: "POST",
    body: { baseUrl: ENDPOINT, apiKey: fakeApiKey("custom", "ok"), models: ["fake-chat"] },
  });
  expect(added.status).toBe(201);
  const { credential } = await added.json<{ credential: { id: string } }>();
  const choice = { credentialId: credential.id, modelId: "fake-chat" };
  const slots = await call("/model-slots", {
    method: "PUT",
    body: { chat: choice, check: choice },
  });
  expect(slots.status).toBe(200);
}

async function usePresetSlot(): Promise<void> {
  const { credentials } = await (
    await call("/credentials")
  ).json<{ credentials: { id: string; provider: string }[] }>();
  const deepseek = credentials.find((item) => item.provider === "deepseek")!;
  const choice = { credentialId: deepseek.id, modelId: "deepseek-v4-pro" };
  const slots = await call("/model-slots", {
    method: "PUT",
    body: { chat: choice, check: choice },
  });
  expect(slots.status).toBe(200);
}

async function removeEndpoints(): Promise<void> {
  const { credentials } = await (
    await call("/credentials")
  ).json<{ credentials: { id: string; provider: string }[] }>();
  for (const item of credentials.filter((entry) => entry.provider === "custom")) {
    await call(`/credentials/${item.id}`, { method: "DELETE" });
  }
}

beforeAll(async () => {
  await installKek();
  await openAccess();
  await connectDeepSeek();
});

beforeEach(async () => {
  await openAccess();
  await env.BOT_CONFIG.put("features", JSON.stringify({ v: 1, customEndpoints: true }));
  await useEndpointSlot();
});

afterEach(async () => {
  await usePresetSlot();
  await removeEndpoints();
  await deleteAllBots();
  await setContextBudget(null);
  await env.BOT_CONFIG.delete("features");
});

describe("端点来源位（runs.custom_context）", () => {
  it("端点 Run 为 true；切到预设后上下文里还有端点回复的 Run 也为 true，Run 中途驱逐后恢复仍为 true", async () => {
    const bot = await createBot("Endpoint");
    const client = await ChatClient.open(bot);
    await client.say("e1", "hello from the endpoint");
    await usePresetSlot();
    client.send("e2", "[hang] one two three four");
    await client.until(() => client.streamed("e2"));
    // 等 harness 把已流出的 chunk 刷进流表（100 ms 定时刷）。
    await new Promise((resolve) => setTimeout(resolve, 300));
    const [hanging, endpoint] = await runsOf(bot);
    expect(endpoint).toMatchObject({ provider: "custom", customContext: true, tainted: false });
    expect(hanging).toMatchObject({
      operationId: "e2",
      status: "running",
      provider: "deepseek",
      modelOrigin: "preset",
      customContext: true,
      tainted: false,
    });

    await evict();
    await client.until(() => client.frames.length > 0);
    const settled = await recoverAfterEviction(bot);
    expect(settled).toMatchObject({
      runId: hanging!.runId,
      status: "succeeded",
      modelOrigin: "preset",
      customContext: true,
      tainted: false,
    });
  }, 30_000);

  it("前置摘要来自端点：预设上的 Run 记端点来源；换成预设做的摘要即解除", async () => {
    await usePresetSlot();
    const bot = await createBot("Prelude");
    const client = await ChatClient.open(bot);
    await client.say("s0", "hello");
    const record = (modelOrigin: "preset" | "custom") =>
      runInDurableObject(ownerStub(), (_i, state) =>
        createOwnerStores(state.storage).compactions.insert({
          botId: bot,
          cutMessageId: "m-archived",
          summary: "## 待跟进\n无",
          ledger: EMPTY_CONSTRAINT_LEDGER,
          approvalLedger: EMPTY_APPROVAL_LEDGER,
          degraded: true,
          taintSources: [],
          modelOrigin,
          callId: null,
        }),
      );
    await record("custom");
    await client.say("s1", "and now?");
    await record("preset");
    await client.say("s2", "and now?");
    client.close();
    const [after, sourced, before] = await runsOf(bot);
    expect(before).toMatchObject({ operationId: "s0", customContext: false });
    expect(sourced).toMatchObject({
      operationId: "s1",
      modelOrigin: "preset",
      customContext: true,
    });
    expect(after).toMatchObject({ operationId: "s2", customContext: false, tainted: false });
  });
});

describe("端点 × 压缩（ADR-0242 §14）", () => {
  /** 短轮次：推着每轮收尾判软阈值，标记照样进摘要输入。 */
  const short = (id: string, probe: string) => `${id} [summary:ok] [probe:${probe}]`;

  /** 一轮一轮聊短的，直到压缩记录到 `count` 条（每轮收尾都判软阈值）。 */
  async function chatUntilCompacted(
    client: ChatClient,
    bot: string,
    prefix: string,
    probe: string,
    count: number,
  ): Promise<void> {
    for (let i = 0; i < 40; i += 1) {
      await client.say(`${prefix}${String(i)}`, short(`${prefix}${String(i)}`, probe));
      const snapshot = await compactionSettled(bot);
      if (snapshot.records.length === count && !snapshot.busy) return;
    }
    throw new Error(`no compaction #${String(count)}`);
  }

  it("端点模式按托管阈值压缩；端点上照常摘要并记 custom，切到预设后第一次压缩不含旧摘要与端点正文、记 preset，之后端点来源解除", async () => {
    await setContextBudget({ hosted: HOSTED_LOW });
    const probe = `endpoint-${crypto.randomUUID()}`;
    const bot = await createBot("Endpoint compaction", { preload: false });
    const client = await ChatClient.open(bot);

    // 端点上：两轮长的（约 8K 一轮）先过托管软阈值，再聊短的直到切走第一轮
    await client.say("c1", longMessage("MARK-C1", probe));
    await client.say("c2", longMessage("MARK-C2", probe));
    await chatUntilCompacted(client, bot, "short-c", probe, 1);
    const first = await compactionSnapshot(bot);
    expect(first.records[0]).toMatchObject({
      model_origin: "custom",
      taint_sources_json: "[]",
      degraded: 0,
    });
    const [onEndpoint] = await drainProbe(probe);
    // 还在端点上：端点 Run 的助手正文照常进摘要（写意图本来全部人审）
    expect(onEndpoint!.provider).toBe("custom");
    expect(onEndpoint!.firstUserText).toContain("[用户] MARK-C1");
    expect(onEndpoint!.firstUserText).toContain("[助手] Echo: MARK-C1");

    // 切到预设（BYOK DeepSeek 按 BYOK 档判，这里也压低）：上下文里还有端点的回复和端点摘要，新 Run 记端点来源
    await usePresetSlot();
    await setContextBudget({ hosted: HOSTED_LOW, byok: HOSTED_LOW });
    await client.say("p1", longMessage("MARK-P1", probe));
    const [p1] = await runsOf(bot);
    expect(p1).toMatchObject({
      operationId: "p1",
      modelOrigin: "preset",
      customContext: true,
      tainted: false,
    });
    // 切换后第一次压缩（p1 收尾时，热尾只按尾部预算切：p1 之前的端点轮次整段切走）：不喂旧的端点摘要，端点 Run 的助手正文隔离、
    // 用户原话照留
    const second = await compactionSettled(bot);
    expect(second.records).toHaveLength(2);
    expect(second.records[1]).toMatchObject({
      model_origin: "preset",
      taint_sources_json: "[]",
      degraded: 0,
    });
    const [afterSwitch] = await drainProbe(probe);
    expect(afterSwitch!.provider).toBe("deepseek");
    expect(afterSwitch!.firstUserText).toContain("<上一版摘要>\n（无）\n</上一版摘要>");
    expect(afterSwitch!.firstUserText).toContain("[用户] MARK-C2");
    expect(afterSwitch!.firstUserText).toContain("[助手] （正文已隔离，不进摘要）");
    expect(afterSwitch!.firstUserText).not.toContain("Echo: MARK-C2");
    expect(afterSwitch!.firstUserText).toContain("[用户] short-c");
    expect(afterSwitch!.firstUserText).not.toContain("Echo: short-c");

    // 再压一次（切走 p1）：上一版摘要是预设做的，照常作输入；看得到端点产出的 p1 隔离。延迟 tool 放进已加载集撑起基线
    //（ADR-0294 起常驻集只有约 12K，短轮次 40 轮内够不到 30K 软阈值；本用例量的是摘要输入，不是暴露）
    await preloadDeferredTools(ownerStub(), bot);
    await chatUntilCompacted(client, bot, "short-q", probe, 3);
    const third = await compactionSnapshot(bot);
    expect(third.records[2]).toMatchObject({
      model_origin: "preset",
      taint_sources_json: "[]",
      degraded: 0,
    });
    const [lastCut] = await drainProbe(probe);
    expect(lastCut!.firstUserText).not.toContain("<上一版摘要>\n（无）\n</上一版摘要>");
    expect(lastCut!.firstUserText).toContain("[用户] MARK-P1");
    expect(lastCut!.firstUserText).not.toContain("Echo: MARK-P1");

    await client.say("after", "how are we doing?");
    client.close();
    const [released] = await runsOf(bot);
    expect(released).toMatchObject({
      operationId: "after",
      modelOrigin: "preset",
      customContext: false,
      tainted: false,
    });
  }, 120_000);
});
