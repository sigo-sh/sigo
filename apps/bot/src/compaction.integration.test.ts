// 压缩编排 × workerd，托管档（SIGLA-2010，ADR-0242 §6 / §7）：后台软触发在 onTurnEnd 里搬家、驱逐后待办能续、摘要在生成时到硬上限只发
// 一个请求、硬路径摘要失败照常搬家并记欠账（下次成功后欠账清零、欠账段里的新增与撤销都生效）、额度 ≤ 0 时不发摘要也不搬，以及托管
// 缺省阈值下每次主调用请求体 ≤ 144K。所有者用 fakeServer 的「n」账户，没接 BYOK（托管）；provider 出站落替身。
// BYOK 档的同类断言在 `longThread.integration.test.ts`。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { fakeApiKey, releaseFakeGate } from "@sigla/model-access/testing";

import {
  call,
  ChatClient,
  cjkRow,
  compactionSettled,
  compactionSnapshot,
  createBot,
  deleteAllBots,
  drainProbe,
  eventually,
  evict,
  HOSTED_LONG,
  installKek,
  openAccess,
  ownerStub,
  resetStrategy,
  runsOf,
  seedRows,
  selectAccount,
  setContextBudget,
  setStrategyGuide,
} from "../tests/testing/longThreadKit";

selectAccount(HOSTED_LONG);

async function installSecret(binding: unknown, value: string): Promise<void> {
  const admin = await (
    binding as Record<string, () => Promise<{ create(value: string): Promise<string> }>>
  )["SecretsStoreSecret::admin_api"]!();
  await admin.create(value).catch(() => undefined);
}

/** 托管每日额度（微美元）：缺省给足，额度用例自己调小。 */
async function setDailyAllowance(microUsd: number): Promise<void> {
  await env.BOT_CONFIG.put("hosted", JSON.stringify({ v: 1, dailyAllowanceMicroUsd: microUsd }));
}

/** 一批没有 Run 的旧轮次：220 行 × 230 token ≈ 5 万估算，带替身标记。 */
const seed = (bot: string, prefix: string, marks: string) =>
  seedRows(bot, 220, 0, prefix, cjkRow(230, marks));

beforeAll(async () => {
  await installKek();
  await installSecret(env.HOSTED_DEEPSEEK_API_KEY, fakeApiKey("deepseek", "ok"));
});

beforeEach(async () => {
  await openAccess();
  await setDailyAllowance(100_000_000);
});

afterEach(async () => {
  await deleteAllBots();
  await setContextBudget(null);
  await env.BOT_CONFIG.delete("hosted");
  await resetStrategy();
  await runInDurableObject(ownerStub(), (_i, state) => {
    state.storage.sql.exec("DELETE FROM bot_allowance_buckets");
    state.storage.sql.exec("DELETE FROM bot_allowance_claims");
    for (const table of [
      "skill_thread_refs",
      "skill_version_files",
      "skill_versions",
      "skill_blobs",
      "skill_entries",
    ]) {
      state.storage.sql.exec(`DELETE FROM ${table}`);
    }
  });
});

describe("后台软触发（onTurnEnd）", () => {
  /** 软阈值低、硬上限高：首调前不同步压缩，只在收尾后台压。 */
  const SOFT_ONLY = { softTokens: 30_000, hardTokens: 150_000, tailTokens: 2_000 };

  it("到软阈值：Run 收尾后后台摘要，没有 Run 在跑时搬家；搬家不给在连客户端推帧，下一轮请求体带上摘要", async () => {
    await setContextBudget({ hosted: SOFT_ONLY });
    const probe = `soft-${crypto.randomUUID()}`;
    const bot = await createBot(`[probe:${probe}]`);
    await seed(bot, "s", `[summary:ok] [probe:${probe}]`);
    const client = await ChatClient.open(bot);
    await client.say("s1", "你好");
    const framesAtTurnEnd = client.frames.length;
    const snapshot = await eventually(async () => {
      const current = await compactionSnapshot(bot);
      return current.records.length > 0 && !current.busy ? current : null;
    });
    expect(snapshot.records[0]).toMatchObject({ degraded: 0 });
    expect(snapshot.archive).toMatchObject({ generations: 1 });
    expect(snapshot.job).toBeNull();
    // 搬家 0 事件（ADR-0242 §1）：收尾之后连接上再没有帧
    expect(client.frames.length).toBe(framesAtTurnEnd);

    await client.say("s2", "再来");
    client.close();
    const { main, summaries } = await drainProbe(probe);
    expect(summaries).toHaveLength(1);
    expect(main.at(-1)!.firstUserText).toContain(
      "[Earlier conversation, compacted by the platform]",
    );
    const [second, first] = await runsOf(bot);
    expect([first?.status, second?.status]).toEqual(["succeeded", "succeeded"]);
  }, 30_000);

  it("用过 skill 的线程（ADR-0307 §4.3）：压缩记录快照用过的 skill 名，前置块列出；摘要输入不含 skill 正文", async () => {
    await setContextBudget({ hosted: SOFT_ONLY });
    const created = await call("/skills", {
      method: "POST",
      body: {
        name: "morning-note",
        title: "",
        description: "Write the morning brief.",
        body: "SKILL-BODY-NOT-IN-SUMMARY",
      },
    });
    expect(created.status).toBe(201);
    const probe = `skill-${crypto.randomUUID()}`;
    const bot = await createBot(`[probe:${probe}]`);
    await seed(bot, "k", `[summary:ok] [probe:${probe}]`);
    const client = await ChatClient.open(bot);
    await client.say("k1", '[tool:read_skill@{"name":"morning-note"}]');
    const snapshot = await eventually(async () => {
      const current = await compactionSnapshot(bot);
      return current.records.length > 0 && !current.busy ? current : null;
    });
    expect(snapshot.records[0]).toMatchObject({ used_skills_json: '["morning-note"]' });

    await client.say("k2", "再来");
    client.close();
    const { main, summaries } = await drainProbe(probe);
    expect(summaries).toHaveLength(1);
    expect(JSON.stringify(summaries[0])).not.toContain("SKILL-BODY-NOT-IN-SUMMARY");
    expect(main.at(-1)!.firstUserText).toContain(
      "Skills used in this thread (their instructions are not kept here; call read_skill again before following one): morning-note",
    );
  }, 30_000);

  it("摘要出来时有 Run 在跑：落待办等着，在那个 Run 的 onTurnEnd 里搬家", async () => {
    await setContextBudget({ hosted: SOFT_ONLY });
    const probe = `deferred-${crypto.randomUUID()}`;
    const bot = await createBot(`[probe:${probe}]`);
    await seed(bot, "d", `[summary:slow] [probe:${probe}]`);
    const client = await ChatClient.open(bot);
    await client.say("d1", "你好");
    // 这一轮的模型流停在替身闸门上，摘要必然在它跑着时出来；不靠「慢吐约 3 s > 摘要 800 ms」的墙钟窗口（SIGLA-2321）
    const gate = `deferred-${crypto.randomUUID()}`;
    client.send(
      "d2",
      `[gate:${gate}] one two three four five six seven eight nine ten eleven twelve`,
    );
    const waiting = await eventually(async () => {
      const current = await compactionSnapshot(bot);
      return current.job?.["prepared_json"] != null ? current : null;
    });
    expect(waiting.records).toHaveLength(0);
    expect(waiting.archive).toBeNull();
    const [running] = await runsOf(bot);
    await releaseFakeGate(gate);
    expect(running?.status).toBe("running");

    await client.until(() =>
      client.frames.find(
        (frame) =>
          frame["type"] === "cf_agent_use_chat_response" &&
          frame["id"] === "d2" &&
          frame["done"] === true,
      ),
    );
    const moved = await eventually(async () => {
      const current = await compactionSnapshot(bot);
      return current.records.length > 0 ? current : null;
    });
    client.close();
    expect(moved.job).toBeNull();
    expect(moved.archive).toMatchObject({ generations: 1 });
    expect((await drainProbe(probe)).summaries).toHaveLength(1);
  }, 30_000);

  it("驱逐后待办能续：摘要请求挂住时 DO 被驱逐，续跑回调按记下的切点重发并搬家", async () => {
    await setContextBudget({ hosted: SOFT_ONLY });
    const probe = `evict-${crypto.randomUUID()}`;
    const bot = await createBot(`[probe:${probe}]`);
    await seed(bot, "e", `[summary:stall-once] [probe:${probe}]`);
    const client = await ChatClient.open(bot);
    await client.say("e1", "你好");
    const pending = await eventually(async () => {
      const current = await compactionSnapshot(bot);
      return current.busy && current.job !== null ? current : null;
    });
    expect(pending.job).toMatchObject({ prepared_json: null });
    client.close();

    await evict();
    const stub = ownerStub();
    // 每 bot 至多一个续跑回调；同一 DO 里别的用例删掉的 bot 也可能留着（到点是空操作）
    const resumes = await runInDurableObject(stub, (_i, state) => {
      const jobs = state.storage.sql
        .exec<{ id: string }>("SELECT id FROM cf_agents_jobs WHERE fn = 'resumeCompaction'")
        .toArray();
      state.storage.sql.exec(
        "UPDATE cf_agents_jobs SET time = ? WHERE fn = 'resumeCompaction'",
        Date.now() - 1,
      );
      return jobs.length;
    });
    expect(resumes).toBeGreaterThanOrEqual(1);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    const done = await eventually(async () => {
      const current = await compactionSnapshot(bot);
      return current.records.length > 0 && !current.busy ? current : null;
    });
    expect(done.job).toBeNull();
    expect(done.archive).toMatchObject({ generations: 1 });
    // 挂住的那次 + 续跑重发的一次
    expect((await drainProbe(probe)).summaries).toHaveLength(2);
  }, 60_000);

  it("额度 ≤ 0：后台不发摘要请求、不搬家", async () => {
    await setContextBudget({ hosted: SOFT_ONLY });
    // 1 微美元：第一轮就把额度扣成负数，收尾时的压缩被拒
    await setDailyAllowance(1);
    const probe = `dry-${crypto.randomUUID()}`;
    const bot = await createBot(`[probe:${probe}]`);
    await seed(bot, "x", `[summary:ok] [probe:${probe}]`);
    const client = await ChatClient.open(bot);
    await client.say("x1", "你好");
    client.close();
    const snapshot = await compactionSettled(bot);
    expect(snapshot.records).toHaveLength(0);
    expect(snapshot.archive).toBeNull();
    expect(snapshot.job).toBeNull();
    const { main, summaries } = await drainProbe(probe);
    expect(main).toHaveLength(1);
    expect(summaries).toHaveLength(0);
  }, 30_000);
});

describe("首调前硬上限（同步）", () => {
  /**
   * 硬上限卡在两轮之间：灌 220 行 ≈ 5.5 万估算后，第一轮首调（无 anchor，基线 1.6 万 + 估算 ≈ 7.1 万）低于它，第二轮首调（anchor =
   * 替身回报 ≈ (估算 + tool 定义 1.5 万) × 1.16 ≈ 8.1 万）越过它。
   */
  const HARD = { softTokens: 30_000, hardTokens: 76_000, tailTokens: 2_000 };

  it("摘要在生成时到硬上限：等它，只有一个摘要请求；当次调用已滤掉搬走的行", async () => {
    await setContextBudget({ hosted: HARD });
    const probe = `wait-${crypto.randomUUID()}`;
    const bot = await createBot(`[probe:${probe}]`);
    await seed(bot, "w", `[summary:slow] [probe:${probe}]`);
    const client = await ChatClient.open(bot);
    await client.say("w1", "你好");
    // 后台摘要正在生成（800 ms）时下一轮就到了硬上限（harness 先回完成帧再调 onTurnEnd，等它开始）
    await eventually(async () => (await compactionSnapshot(bot)).busy);
    expect((await compactionSnapshot(bot)).records).toHaveLength(0);
    await client.say("w2", "继续");
    client.close();
    const snapshot = await compactionSnapshot(bot);
    expect(snapshot.records).toHaveLength(1);
    const { main, summaries } = await drainProbe(probe);
    expect(summaries).toHaveLength(1);
    // 第二轮的首调：前置了摘要，体量比第一轮小（搬走的行不在请求里）
    expect(main).toHaveLength(2);
    expect(main[1]!.firstUserText).toContain("[Earlier conversation, compacted by the platform]");
    expect(main[1]!.measure.estimatedTokens).toBeLessThan(main[0]!.measure.estimatedTokens / 2);
  }, 30_000);

  it("硬路径摘要失败：照常搬家、请求体是降级格式、记欠账；下次成功后欠账清零，欠账段里的新增和撤销都生效", async () => {
    await setContextBudget({ hosted: HARD });
    const probe = `debt-${crypto.randomUUID()}`;
    const bot = await createBot(`[probe:${probe}]`);
    const client = await ChatClient.open(bot);
    await client.say("k1", "以后，杠杆不超过 5x。");
    await client.say("k2", "还有，不碰 meme 币。");
    await client.say("k3", "算了，meme 也可以碰了。");
    await seedRows(
      bot,
      200,
      0,
      "k",
      cjkRow(600, `[summary:garbage] [probe:${probe}]`, { shortUser: true }),
    );
    await client.say("k4", "继续");
    let snapshot = await compactionSettled(bot);
    expect(snapshot.records).toHaveLength(1);
    expect(snapshot.records[0]).toMatchObject({ degraded: 1 });
    expect(snapshot.archive).toMatchObject({ generations: 1 });
    expect(snapshot.failures).toBe(1);
    let { main, summaries } = await drainProbe(probe);
    // 硬路径只发一次（不退避重试）
    expect(summaries).toHaveLength(1);
    const degraded = main.at(-1)!.firstUserText;
    expect(degraded).toContain("未摘要的用户原话");
    expect(degraded).toContain("杠杆不超过 5x");

    await seedRows(
      bot,
      200,
      0,
      "k2",
      cjkRow(600, `[summary:debt-settle] [probe:${probe}]`, { shortUser: true }),
    );
    await client.say("k5", "再继续");
    client.close();
    snapshot = await compactionSettled(bot);
    expect(snapshot.records).toHaveLength(2);
    const settled = snapshot.records[1]!;
    expect(settled).toMatchObject({ degraded: 0 });
    expect(snapshot.failures).toBe(0);
    // 欠账段（归档里的原话）的新增与撤销都进了账本：C1 留着，C2 新增后被撤销
    expect(JSON.parse(String(settled["ledger_json"]))).toEqual({
      entries: [{ id: 1, date: expect.any(String), quote: "杠杆不超过 5x", revises: null }],
      nextId: 3,
    });
    ({ main, summaries } = await drainProbe(probe));
    expect(summaries).toHaveLength(1);
    const after = main.at(-1)!.firstUserText;
    expect(after).not.toContain("未摘要的用户原话");
    expect(after).toContain("「杠杆不超过 5x」");
    expect(after).not.toContain("不碰 meme 币");
  }, 60_000);
});

describe("托管缺省阈值的绝对上限（ADR-0242 §6）", () => {
  it("真管线多次压缩：每次主调用请求体 ≤ 144K（托管），上限由测试独立算请求体", async () => {
    // 1 万个汉字 ≈ 5.8K token：一个 Run 调 10 次 ≈ 单 Run 增量 48K 用满
    await setStrategyGuide("仓位价格风险杠杆止损".repeat(1_000));
    const probe = `cap-hosted-${crypto.randomUUID()}`;
    const bot = await createBot(`[probe:${probe}]`);
    const client = await ChatClient.open(bot);
    await client.say("c0", "你好");
    for (let round = 1; round <= 3; round += 1) {
      // ≈ 6.5 万估算：首调前有效上下文压在硬上限 80K 之下，本 Run 再涨满 48K；下一句越过硬上限，同步压缩
      await seedRows(
        bot,
        300,
        0,
        `c${String(round)}`,
        cjkRow(215, `[summary:ok] [probe:${probe}]`),
      );
      await client.say(`c${String(round)}a`, "[tool:get_strategy_guide*10]");
      await client.say(`c${String(round)}b`, "接着说");
      await compactionSettled(bot);
    }
    client.close();
    const { main } = await drainProbe(probe);
    const snapshot = await compactionSnapshot(bot);
    expect(snapshot.records.length).toBeGreaterThanOrEqual(3);
    const largest = Math.max(...main.map((request) => request.measure.estimatedTokens));
    expect(largest).toBeLessThanOrEqual(144_000);
    // 换成真实 token 口径（替身按请求体估算 × 1.16 回报，同真 provider 的偏差方向）也不越线；阈值与增量预算都按这个口径，
    // 峰值确实越过了硬上限 80K（单 Run 增量用满），上限断言才有意义
    const largestReported = Math.max(...main.map((request) => request.reportedPromptTokens));
    expect(largestReported).toBeGreaterThan(80_000);
    expect(largestReported).toBeLessThanOrEqual(144_000);
  }, 120_000);
});
