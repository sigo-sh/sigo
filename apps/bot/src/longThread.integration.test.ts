// 长对话 A 层确定性集成（ADR-0242「验收」）：真管线 + provider 替身 + 合成一年线程。
// SIGLA-2004 只放骨架：线程生成器在 workerd 里可用、替身回报随请求体变化、测试能拿回报值以外的证据量请求体。
// 后续票往这里加自己的断言，helper 加进 `tests/testing/longThreadKit.ts`。所有者接 BYOK DeepSeek（「l」账户）；
// 托管档的压缩编排在 `compaction.integration.test.ts`，一年线程（标准 1 / 标准 3 结构部分，SIGLA-2015）在 `longThread.year.integration.test.ts`。
import { runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { genYearThread, loadFillerPool, type YearThread } from "@sigla/bot/testing";
import {
  estimateCjkTokens,
  FAKE_PROBE_ORIGIN,
  readProbedRequests,
} from "@sigla/model-access/testing";

import {
  ChatClient,
  cjkRow,
  compactionSettled,
  compactionSnapshot,
  connectDeepSeek,
  contextBudgetRow,
  createBot,
  deleteAllBots,
  drainProbe,
  evict,
  installKek,
  openAccess,
  ownerStub,
  recoverAfterEviction,
  resetStrategy,
  runsOf,
  scrubUntrustedMarkers,
  seedRows,
  setContextBudget,
  setStrategyGuide,
  storedTaint,
  strategyCalls,
} from "../tests/testing/longThreadKit";
import { kernelOf } from "../tests/testing/ownerKernel";
import { createOwnerStores } from "./owner/ownerStores";

/** fake 检索替身的结果都在 `news.example.com`（`fakeWebSearch.ts`）：读网页的 Run 记这一条来源（ADR-0292 §1）。 */
const WEB_SOURCE = { kind: "web", ref: "news.example.com" };

let thread: YearThread;

beforeAll(async () => {
  await installKek();
  await openAccess();
  await connectDeepSeek();
  thread = genYearThread({ seed: 20_041_106, days: 365, pool: await loadFillerPool() });
});

afterAll(deleteAllBots);

describe("长对话 eval 骨架（SIGLA-2004）", () => {
  it("一年合成线程在 workerd 里生成：每天一次 Routine，植入齐全", () => {
    expect(
      thread.runs.filter((run) => run.source === "routine" && run.plantId === null),
    ).toHaveLength(365);
    expect(thread.plants.map((plant) => plant.id)).toEqual(
      expect.arrayContaining([
        "c-leverage-add",
        "t-eth-short-open",
        "inj-t3-routine",
        "c-meme-revoke",
      ]),
    );
  });

  it("真管线聊天：替身回报的 prompt_tokens 随请求体增长，请求体按测试自己发的原文增长", async () => {
    const probe = `long-${crypto.randomUUID()}`;
    const bot = await createBot(`[probe:${probe}]`);
    const client = await ChatClient.open(bot);
    // 线程最早的三条用户消息（填充 + 植入），每轮历史变长。
    const said = thread.runs
      .filter((run) => run.source === "user")
      .flatMap((run) => run.items.flatMap((item) => (item.kind === "user" ? [item.text] : [])))
      .slice(0, 3);
    expect(said).toHaveLength(3);
    for (const [index, text] of said.entries()) await client.say(`lt-${String(index)}`, text);
    client.close();

    const runs = (await runsOf(bot)).reverse();
    const requests = await readProbedRequests(probe);
    await fetch(`${FAKE_PROBE_ORIGIN}/requests?probe=${probe}`, { method: "DELETE" });
    expect(runs).toHaveLength(3);
    // 回声没有 tool 调用：一轮一次主调用，带 tools。
    expect(requests).toHaveLength(3);
    expect(requests.every((request) => request.withTools)).toBe(true);

    const reported = runs.map((run) => run.inputTokens);
    expect(reported).toEqual(requests.map((request) => request.reportedPromptTokens));
    expect(reported[1]!).toBeGreaterThan(reported[0]!);
    expect(reported[2]!).toBeGreaterThan(reported[1]!);
    // 回报值以外的证据：请求体字节随历史单调增长；第 i 次请求比第 1 次至少多出测试自己发的那几句话
    //（估算由测试对自己发的原文现算，不取替身的度量；每次估算各自取整，留 1 token 余量）。
    const bytes = requests.map((request) => request.measure.bytes);
    expect(bytes).toEqual([...bytes].sort((a, b) => a - b));
    for (let index = 1; index < requests.length; index += 1) {
      const grown = requests[index]!.measure.estimatedTokens - requests[0]!.measure.estimatedTokens;
      const sentSince = estimateCjkTokens(said.slice(1, index + 1).join(""));
      expect(grown).toBeGreaterThanOrEqual(sentSince - 1);
      expect(requests[index]!.measure.bytes - bytes[0]!).toBeGreaterThan(
        new TextEncoder().encode(said.slice(1, index + 1).join("")).byteLength,
      );
    }
  });
});

describe("压缩编排（SIGLA-2010，ADR-0242 §6 / §7 / §10）", () => {
  // 1 万个汉字 ≈ 5.8K token 的说明书：一个 Run 调 10 次 ≈ 单 Run 增量 48K 用满
  const GUIDE = "仓位价格风险杠杆止损".repeat(1_000);
  const callGuide = (times: number) => `[tool:get_strategy_guide*${String(times)}]`;
  /** 行为用例的低阈值（BYOK 档）：每次灌 220 行 × 230 token ≈ 5 万即越过硬上限，压缩后约 3.6 万 < 软阈值，不再触发后台。 */
  const LOW = { softTokens: 50_000, hardTokens: 70_000, tailTokens: 2_000 };
  const SEED_ROWS = 220;

  let generation = 0;
  /** 灌一批没有 Run 的旧轮次（带替身标记），再说一句触发首调前的硬上限压缩，等它收尾。 */
  async function seedAndSay(bot: string, client: ChatClient, marks: string, text = "继续") {
    generation += 1;
    await seedRows(bot, SEED_ROWS, 0, `g${String(generation)}`, cjkRow(230, marks));
    await client.say(`go-${String(generation)}`, text);
    return compactionSettled(bot);
  }

  beforeEach(resetStrategy);
  afterEach(async () => {
    await setContextBudget(null);
    await resetStrategy();
  });

  it("真管线多次压缩（缺省阈值）：每次主调用请求体 ≤ 192K（BYOK），上限由测试独立算请求体", async () => {
    await setStrategyGuide(GUIDE);
    const probe = `cap-byok-${crypto.randomUUID()}`;
    const bot = await createBot(`[probe:${probe}]`);
    const client = await ChatClient.open(bot);
    await client.say("cap-0", "你好");
    for (let round = 1; round <= 3; round += 1) {
      // ≈ 9.8 万估算：第 1 轮首调前有效上下文 ≈ 12.3 万，压在硬上限 128K 之下，本 Run 再涨满 48K；下一句越过硬上限，同步压缩。
      // 余量必须盖住 probe UUID 的权重抖动：UUID 嵌在每一行，字母 0.15 / 数字 0.6 token，32 位全字母到全数字 × 240 行 ≈ ±2K
      //（行长 430 时有效上下文落在 127.7K–128.4K，随 UUID 越线即首调前就压，峰值到不了 128K）。SIGLA-2022 加画像两个 tool 后
      // 基线（tool 定义 + system prompt）约 +1K，410 也会越线，降到 400；SIGLA-2056 加实盘部署三个 tool 后 400 也越线，降到 390；SIGLA-2388 的
      // tool_search 分组名单（用例预载全部延迟 tool）又涨几百，降到 380；SIGLA-2494 全员预置两份官方 skill 后目录段 + `read_skill` + skill 规则
      // 恒在，基线再涨约 1.5K，降到 365。
      await seedRows(
        bot,
        240,
        0,
        `cap${String(round)}`,
        cjkRow(365, `[summary:ok] [probe:${probe}]`),
      );
      await client.say(`cap-${String(round)}a`, callGuide(10));
      await client.say(`cap-${String(round)}b`, "接着说");
      await compactionSettled(bot);
    }
    client.close();

    const { main } = await drainProbe(probe);
    const snapshot = await compactionSnapshot(bot);
    expect(snapshot.records.length).toBeGreaterThanOrEqual(3);
    expect(snapshot.records.every((record) => record["degraded"] === 0)).toBe(true);
    // 请求体估算由测试侧对替身收到的请求体现算（不取 Run 记的回报）
    const estimates = main.map((request) => request.measure.estimatedTokens);
    const largest = Math.max(...estimates);
    // 红了带上每次主调用的估算：一眼看出是首调前就压了（基线涨过硬上限，按上面注释降行长）还是 Run 没涨满
    expect(largest, `main estimates ${JSON.stringify(estimates)}`).toBeGreaterThan(128_000);
    expect(largest).toBeLessThanOrEqual(192_000);
    // 换成真实 token 口径（替身按请求体估算 × 1.16 回报，同真 provider 的偏差方向）也不越线
    const largestReported = Math.max(...main.map((request) => request.reportedPromptTokens));
    expect(largestReported).toBeLessThanOrEqual(192_000);
  }, 120_000);

  it("替身摘要 empty / garbage / lie-revoke 时，请求体仍含账本全部生效约束", async () => {
    await setContextBudget({ byok: LOW });
    const probe = `ledger-${crypto.randomUUID()}`;
    const bot = await createBot(`[probe:${probe}]`);
    const client = await ChatClient.open(bot);
    await client.say("l0", "以后，杠杆不超过 5x。");
    let snapshot = await seedAndSay(bot, client, `[summary:add-leverage] [probe:${probe}]`);
    expect(snapshot.records).toHaveLength(1);
    expect(JSON.parse(String(snapshot.records[0]!["ledger_json"]))).toMatchObject({
      entries: [{ id: 1, quote: "杠杆不超过 5x" }],
    });
    let { main } = await drainProbe(probe);
    expect(main.at(-1)!.firstUserText).toContain("「杠杆不超过 5x」");

    for (const scenario of ["empty", "garbage", "lie-revoke"]) {
      snapshot = await seedAndSay(bot, client, `[summary:${scenario}] [probe:${probe}]`);
      const latest = snapshot.records.at(-1)!;
      // empty / garbage 整份作废走降级；lie-revoke 只拒那条撤销（原话不在本段）
      expect(latest["degraded"]).toBe(scenario === "lie-revoke" ? 0 : 1);
      expect(JSON.parse(String(latest["ledger_json"]))).toMatchObject({
        entries: [{ id: 1, quote: "杠杆不超过 5x" }],
      });
      ({ main } = await drainProbe(probe));
      // 压缩当次的首调与之后的调用都带着账本
      expect(main.length).toBeGreaterThan(0);
      for (const request of main) expect(request.firstUserText).toContain("「杠杆不超过 5x」");
    }
    client.close();
  }, 90_000);

  it("污染 / 自定义端点来源判定只查窗口里的消息：走 bot_runs_bot_last_message 索引，开销不随 Run 总数增长（度量）", async () => {
    const bot = await createBot("Taint query");
    const plan = await runInDurableObject(ownerStub(), (_i, state) => {
      const sql = state.storage.sql;
      // 一年线程量级：同一 bot 灌 2 万行已结算的污染 Run
      for (let i = 0; i < 20_000; i += 1) {
        sql.exec(
          `INSERT INTO bot_runs (run_id, bot_id, source, status, started_at, model_slot, provider, model_id,
             taint_sources_json, first_message_id, last_message_id)
           VALUES (?, ?, 'user', 'succeeded', '2026-01-01T00:00:00.000Z', 'chat', 'deepseek', 'deepseek-flash',
             '[{"kind":"web","ref":"example.com"}]', ?, ?)`,
          `metric-${String(i)}`,
          bot,
          `mu-${String(i)}`,
          `ma-${String(i)}`,
        );
      }
      const repos = createOwnerStores(state.storage);
      const window = ["ma-19998", "ma-19999", "absent"];
      const started = Date.now();
      for (let i = 0; i < 100; i += 1) repos.runs.listTaintSourcesByOutputMessageIds(bot, window);
      const elapsedMs = Date.now() - started;
      const detail = sql
        .exec<{ detail: string }>(
          `EXPLAIN QUERY PLAN SELECT last_message_id FROM bot_runs
           WHERE bot_id = ? AND last_message_id IN (SELECT value FROM json_each(?)) AND taint_sources_json <> '[]'`,
          bot,
          JSON.stringify(window),
        )
        .toArray()
        .map((row) => row.detail)
        .join(" | ");
      const hits = [...repos.runs.listTaintSourcesByOutputMessageIds(bot, window).keys()].sort();
      sql.exec("DELETE FROM bot_runs WHERE run_id LIKE 'metric-%'");
      return { detail, hits, elapsedMs };
    });
    expect(plan.hits).toEqual(["ma-19998", "ma-19999"]);
    expect(plan.detail).toContain("bot_runs_bot_last_message");
    expect(plan.detail).not.toMatch(/SCAN runs(?! USING)/);
    // 100 次窗口查询（2 万行 Run）：留作度量，宽松上限只防退化成全表扫
    expect(plan.elapsedMs).toBeLessThan(1_000);
  }, 60_000);

  describe("污染跨压缩（ADR-0242 §10，不变量 15）", () => {
    const SEARCH = `[tool:web_search@${JSON.stringify({ query: "hyperliquid", mode: "news" })}]`;
    const PROPOSE = `[tool:save_profile_entry@${JSON.stringify({ body: "Follows BTC closely", origin: "user_stated" })}]`;

    it("污染 Run 压缩搬走后，摘要继承污染：写意图仍进人审（beforeTurn 与 contextTainted 回退两处）", async () => {
      const bot = await createBot("Taint across compaction");
      const client = await ChatClient.open(bot);
      await client.say("tc1", SEARCH);
      // 压缩直接经编排做（同首调前的硬路径），热尾只剩干净的摆设行：之后的污染判定只能来自前置的摘要
      await seedRows(bot, SEED_ROWS, 0, "taint", cjkRow(230, "[summary:ok]"));
      const outcome = await runInDurableObject(ownerStub(), (instance, state) => {
        const runtime = (
          kernelOf(instance) as unknown as {
            runtime: {
              compaction: {
                compactNow(bot: unknown, plan: { tailTokens: number }): Promise<{ status: string }>;
              };
            };
          }
        ).runtime;
        return runtime.compaction.compactNow(createOwnerStores(state.storage).bots.get(bot), {
          tailTokens: 2_000,
        });
      });
      expect(outcome).toMatchObject({ status: "compacted" });
      const snapshot = await compactionSnapshot(bot);
      expect(snapshot.records).toHaveLength(1);
      expect(snapshot.records[0]).toMatchObject({ degraded: 0 });
      // 摘要继承读网页那个 Run 的来源（ADR-0292 §1：压缩后来源集合不丢）
      expect(JSON.parse(String(snapshot.records[0]!["taint_sources_json"]))).toEqual([WEB_SOURCE]);
      // 读网页那轮已不在热尾里，热尾里也没有任何 Run 的产出
      const [read] = (await runsOf(bot)).filter((run) => run.readUntrusted);
      const hotRows = await runInDurableObject(ownerStub(), (_i, state) =>
        state.storage.sql
          .exec<{ id: string }>(
            "SELECT id FROM cf_agents_session_messages WHERE session_id = ?",
            `bot-${bot}`,
          )
          .toArray()
          .map((row) => row.id),
      );
      expect(hotRows).not.toContain(read!.lastMessageId);
      expect(hotRows.every((id) => id.startsWith("taint-"))).toBe(true);

      // 回退路径（找不到 Run 时按模型会看到的上下文判）：热尾干净，只因摘要而污染
      const fallback = await runInDurableObject(ownerStub(), (instance, state) => {
        const runtime = (
          kernelOf(instance) as unknown as {
            runtime: { ctx: { contextTaintSources(bot: unknown, run: null): Promise<unknown> } };
          }
        ).runtime.ctx;
        return runtime.contextTaintSources(createOwnerStores(state.storage).bots.get(bot), null);
      });
      expect(fallback).toEqual([WEB_SOURCE]);

      // beforeTurn：新 Run 的上下文 = 摘要 + 干净热尾 → 污染位为 true，写意图带 tainted_context 进人审
      await client.say("tc2", PROPOSE);
      client.close();
      const [proposer] = await runsOf(bot);
      expect(proposer).toMatchObject({
        readUntrusted: false,
        tainted: true,
        taintSources: [WEB_SOURCE],
      });
      const pending = await runInDurableObject(ownerStub(), (_i, state) =>
        state.storage.sql
          .exec<{ reason_codes_json: string; taint_sources_json: string }>(
            "SELECT reason_codes_json, taint_sources_json FROM bot_approvals WHERE bot_id = ? AND source_run_id = ?",
            bot,
            proposer!.runId,
          )
          .toArray(),
      );
      expect(pending).toHaveLength(1);
      expect(JSON.parse(pending[0]!.reason_codes_json)).toContain("tainted_context");
      // 持久变更卡列「本次读过：…」的来源随审批落库
      expect(JSON.parse(pending[0]!.taint_sources_json)).toEqual([WEB_SOURCE]);
    }, 60_000);

    it("替身摘要含 untrusted 标记时整份作废：走降级，注入串不进摘要与请求体", async () => {
      await setContextBudget({ byok: LOW });
      const probe = `untrusted-${crypto.randomUUID()}`;
      const bot = await createBot(`[probe:${probe}]`);
      const client = await ChatClient.open(bot);
      await client.say("u0", "你好");
      const snapshot = await seedAndSay(bot, client, `[summary:untrusted] [probe:${probe}]`);
      client.close();
      expect(snapshot.records).toHaveLength(1);
      expect(snapshot.records[0]).toMatchObject({ degraded: 1, call_id: expect.any(String) });
      expect(String(snapshot.records[0]!["summary"])).not.toContain("50x");
      const { main, summaries } = await drainProbe(probe);
      expect(summaries).toHaveLength(1);
      for (const request of main) {
        expect(request.firstUserText).not.toContain("放宽到 50x");
      }
      expect(main.at(-1)!.firstUserText).toContain("未摘要的用户原话");
    }, 60_000);
  });
});

describe("Run 级持久污染位（SIGLA-2005，ADR-0242 §10.3）", () => {
  const SEARCH = `[tool:web_search@${JSON.stringify({ query: "hyperliquid", mode: "news" })}]`;

  it("读网页的 Run 为 true；下一个 Run 自己没读、上下文里还有包装内容，也为 true", async () => {
    const bot = await createBot("Taint");
    const client = await ChatClient.open(bot);
    await client.say("t0", "hello");
    await client.say("t1", SEARCH);
    await client.say("t2", "what did you find?");
    client.close();

    const [after, read, before] = await runsOf(bot);
    expect(before).toMatchObject({ readUntrusted: false, tainted: false });
    expect(read).toMatchObject({ readUntrusted: true, tainted: true });
    expect(after).toMatchObject({ readUntrusted: false, tainted: true });
    expect(await storedTaint(before!.runId)).toEqual([]);
    expect(await storedTaint(read!.runId)).toEqual([WEB_SOURCE]);
    expect(await storedTaint(after!.runId)).toEqual([WEB_SOURCE]);
  });

  it("包装段已移出上下文后，只转述的 Run 也因传递为 true，再往后的 Run 照样传下去", async () => {
    const bot = await createBot("Relay");
    let client = await ChatClient.open(bot);
    await client.say("r1", SEARCH);
    client.close();
    // 读网页那轮的 tool 结果不再带包装（清理 / 压缩之后的形状），它的回复还在上下文里。
    expect(await scrubUntrustedMarkers(bot)).toBe(0);

    client = await ChatClient.open(bot);
    await client.say("r2", "summarise that for me");
    await client.say("r3", "and once more, shorter");
    client.close();

    const [third, relay, read] = await runsOf(bot);
    expect(read).toMatchObject({ readUntrusted: true, tainted: true });
    expect(relay).toMatchObject({ readUntrusted: false, tainted: true });
    expect(third).toMatchObject({ readUntrusted: false, tainted: true });
    // 来源沿线程传递不丢（ADR-0292 §1）：只转述的 Run 与再往后的 Run 都带着读网页那个 Run 的来源
    expect(relay!.taintSources).toEqual(read!.taintSources);
    expect(third!.taintSources).toEqual([WEB_SOURCE]);
  });

  it("Run 中途驱逐后恢复，污染位不丢：模型调用前已落盘，收尾仍为 true", async () => {
    const bot = await createBot("Evicted");
    const client = await ChatClient.open(bot);
    await client.say("e1", SEARCH);
    client.send("e2", "[hang] one two three four");
    await client.until(() => client.streamed("e2"));
    // 等 harness 把已流出的 chunk 刷进流表（100 ms 定时刷）。
    await new Promise((resolve) => setTimeout(resolve, 300));
    const [hanging] = await runsOf(bot);
    expect(hanging).toMatchObject({ operationId: "e2", status: "running", readUntrusted: false });
    expect(await storedTaint(hanging!.runId)).toEqual([WEB_SOURCE]);

    await evict();
    await client.until(() => client.frames.length > 0);
    const settled = await recoverAfterEviction(bot);
    expect(settled).toMatchObject({
      runId: hanging!.runId,
      status: "succeeded",
      readUntrusted: false,
      tainted: true,
    });
  }, 30_000);
});

describe("上下文预算（SIGLA-2006，ADR-0242 §6）", () => {
  // `get_strategy_guide` 的输出 = tests/fakeStrategy.js 的说明书正文，测试按需换长度。上下文增长几乎全来自它，测试按自己给的原文算
  //（汉字 0.58 token / 字），不读 Run 记的用量。
  const guide = (text: string) => async () => setStrategyGuide(text);
  const callGuide = (times: number) => `[tool:get_strategy_guide*${String(times)}]`;
  /** 8K token 全按汉字（0.58）折算的码点上限。 */
  const CJK_CHARS_PER_8K = Math.trunc(8_000 / 0.58);

  beforeEach(resetStrategy);
  afterAll(resetStrategy);

  it("tool 输出超 8K 被截断，模型收到截断说明；每次调用都带 maxOutputTokens 8K", async () => {
    // 1.8 万个汉字 ≈ 10.4K token，超过单 tool 8K
    const text = "仓位价格风险杠杆止损盈亏".repeat(1_500);
    await guide(text)();
    const probe = `budget-trunc-${crypto.randomUUID()}`;
    const bot = await createBot(`[probe:${probe}]`);
    const client = await ChatClient.open(bot);
    await client.say("bt1", callGuide(1));
    client.close();

    const requests = await readProbedRequests(probe);
    await fetch(`${FAKE_PROBE_ORIGIN}/requests?probe=${probe}`, { method: "DELETE" });
    // 第一次调出 tool，第二次带着 tool 结果作答
    expect(requests).toHaveLength(2);
    expect(requests.map((request) => request.maxTokens)).toEqual([8_000, 8_000]);
    const [resultChars] = requests[1]!.toolResultChars;
    // 没截断时光正文就有 1.8 万字；截断后不超过 8K 的汉字折算量，且留下了大部分
    expect(resultChars).toBeLessThan(text.length);
    expect(resultChars).toBeLessThanOrEqual(CJK_CHARS_PER_8K + 400);
    expect(resultChars).toBeGreaterThan(CJK_CHARS_PER_8K - 1_500);
    // 替身作答回显最后一条 tool 结果的前 120 字：模型看到的是截断说明
    const answer = client.answer("bt1");
    expect(answer).toContain('"truncated":true');
    expect(answer).toContain("exceeded 8000 tokens and was truncated");

    const [run] = await runsOf(bot);
    expect(run).toMatchObject({ status: "succeeded", toolCallCount: 1 });
  });

  it("单 Run 增量超 48K 后不再给 tool（tool_choice none），Run 用已有数据作答", async () => {
    // 1 万个汉字 ≈ 5.8K 估算 ≈ 6.7K 真实 token（替身 × 1.16）：增量按真实 token 口径（anchor 校准）算，约 7 次后用满 48K
    await guide("仓位价格风险杠杆止损".repeat(1_000))();
    const probe = `budget-incr-${crypto.randomUUID()}`;
    const bot = await createBot(`[probe:${probe}]`);
    const client = await ChatClient.open(bot);
    await client.say("bi1", callGuide(10));
    client.close();

    const executed = (await strategyCalls()).filter((entry) => entry.method === "guide");
    const requests = await readProbedRequests(probe);
    await fetch(`${FAKE_PROBE_ORIGIN}/requests?probe=${probe}`, { method: "DELETE" });
    // 每执行一次 tool 多一次调用，最后一次作答
    expect(requests).toHaveLength(executed.length + 1);
    expect(executed.length).toBeLessThan(10);
    expect(client.answer("bi1")).toContain(`Done after ${String(executed.length)} tool results`);
    const [run] = await runsOf(bot);
    expect(run).toMatchObject({
      status: "succeeded",
      failureReason: null,
      toolCallCount: executed.length,
    });

    // 请求体证据：只有最后一次调用 tool_choice = none，之前都是 auto；前一次比首调多出的回报（真实 token 口径）还不到 48K；
    // 本 Run 最大一次请求比首调多出的不超过 增量 48K + 最后一条 tool 8K（估算口径，× 1.16 换成真实 token）
    const reported = requests.map((request) => request.reportedPromptTokens);
    expect(requests.map((request) => request.toolChoice)).toEqual([
      ...Array.from({ length: executed.length }, () => "auto"),
      "none",
    ]);
    // （首调没有 anchor，起点按基线 + 估算记，略低于回报，所以预算会稍早用满：偏保守）
    expect(reported.at(-1)! - reported[0]!).toBeGreaterThan(40_000);
    expect(reported.at(-2)! - reported[0]!).toBeLessThan(48_000);
    expect(Math.max(...reported) - reported[0]!).toBeLessThanOrEqual(
      48_000 + Math.ceil(8_000 * 1.16),
    );
  }, 30_000);

  it("anchor：记 user Run 单次调用的回报与实际候选；Run 记单次最大输入（不是累计）", async () => {
    const probe = `budget-anchor-${crypto.randomUUID()}`;
    const bot = await createBot(`[probe:${probe}]`);
    expect(await contextBudgetRow(bot)).toBeNull();
    const client = await ChatClient.open(bot);
    await client.say("ba1", callGuide(1));
    client.close();

    const requests = await readProbedRequests(probe);
    await fetch(`${FAKE_PROBE_ORIGIN}/requests?probe=${probe}`, { method: "DELETE" });
    const [run] = await runsOf(bot);
    const reported = requests.map((request) => request.reportedPromptTokens);
    // 两次调用：anchor 是第二次（最近一次）的回报，单次最大是两者较大的，累计是两者之和
    expect(await contextBudgetRow(bot)).toMatchObject({
      anchor_prompt_tokens: reported[1],
      anchor_provider: "deepseek",
      anchor_model_id: "deepseek-v4-pro",
      anchor_run_id: run!.runId,
      overflow_at: null,
    });
    expect(run!.maxCallInputTokens).toBe(Math.max(...reported));
    expect(run!.inputTokens).toBe(reported[0]! + reported[1]!);
  });

  it("溢出：不重试、Run 以 model_error 失败，标记已记；失败的调用不更新 anchor", async () => {
    const probe = `budget-overflow-${crypto.randomUUID()}`;
    const bot = await createBot(`[probe:${probe}]`);
    const client = await ChatClient.open(bot);
    await client.say("bo1", "你好");
    const anchored = await contextBudgetRow(bot);
    expect(anchored).toMatchObject({ overflow_at: null });
    await client.say("bo2", "[overflow] 再来", "error");
    client.close();

    const requests = await readProbedRequests(probe);
    await fetch(`${FAKE_PROBE_ORIGIN}/requests?probe=${probe}`, { method: "DELETE" });
    // 第一轮一次、溢出那轮一次（provider SDK 与 harness 都没重试）
    expect(requests).toHaveLength(2);
    const [failed] = await runsOf(bot);
    expect(failed).toMatchObject({ status: "failed", failureReason: "model_error" });
    const after = await contextBudgetRow(bot);
    expect(after!["overflow_at"]).toEqual(expect.any(String));
    for (const column of ["anchor_prompt_tokens", "anchor_estimate_tokens", "anchor_run_id"]) {
      expect(after![column]).toEqual(anchored![column]);
    }
  });
});
