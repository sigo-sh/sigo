// 一年线程（SIGLA-2015，ADR-0242「验收」A 层）：真管线 + provider 替身 + 合成一年线程，标准 1（输入不随线程变长而涨）与标准 3 的结构部分
//（摘要与账本的数字都带日期）。所有者接 BYOK DeepSeek（「l」账户），线程生成器与替身见 `@sigla/bot/testing` 的 long-thread。
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { genYearThread, loadFillerPool, type YearThread } from "@sigla/bot/testing";
import { FAKE_PROMPT_TOKENS_PER_ESTIMATE, type ProbedRequest } from "@sigla/model-access/testing";

import {
  bulkSeedTurns,
  ChatClient,
  compactionSettled,
  compactionSnapshot,
  connectDeepSeek,
  createBot,
  deleteAllBots,
  drainProbe,
  installKek,
  openAccess,
  resetStrategy,
  seedTurns,
  setContextBudget,
  setStrategyGuide,
  type SeedRow,
} from "../tests/testing/longThreadKit";

let thread: YearThread;

beforeAll(async () => {
  await installKek();
  await openAccess();
  await connectDeepSeek();
  thread = genYearThread({ seed: 20_041_106, days: 365, pool: await loadFillerPool() });
});

afterAll(deleteAllBots);

describe("一年线程（SIGLA-2015，ADR-0242「验收」标准 1 / 标准 3 结构部分）", () => {
  /**
   * 低阈值（BYOK 档，校验要求 尾部 + 基线 16K < 软 < 硬）：一年合成线程只有约 64 万 token，缺省阈值一年才压几次、第 30 天还没压过，
   * 比不出稳态。硬上限只比压完的上下文（system + tools 约 2.2 万回报 + 尾部）高几千（skill 库与 webhook 合流后基线涨了，阈值随之各抬 1K；
   * SIG-202 观察点库 3 个延迟 tool 预载后基线再涨约 1.4K（定义估算约 1.2K × 1.16），峰值越过绝对上限，阈值再各抬 2K），一个月内压 20 次以上（热尾只按尾部预算切，
   * 每次搬得多，SIGLA-2069 前按 51 行下限是 25 次以上）。
   */
  const YEAR = { softTokens: 23_000, hardTokens: 25_000, tailTokens: 2_000 };
  /** 替身摘要标记，用全角括号与原话隔开：账本核对要求原话两端落在分句边界上。 */
  const MARK = "（[summary:year]）";
  /** 单 Run 增量预算（ADR-0242 §6）。 */
  const RUN_INCREMENT = 48_000;
  /** 1 万个汉字 ≈ 5.8K token 的说明书：重 Run 连调 10 次，约 7 次用满单 Run 增量（第 8 次起 tool_choice none）。 */
  const GUIDE = "仓位价格风险杠杆止损".repeat(1_000);
  /**
   * 两端首调（压完之后、增量之前）的差：前置块里会涨的只有账本（上限 2K）和摘要（逐段条数上限），热尾由尾部预算与「至少保留最近一整轮」定。
   * 留 4K 余量给热尾行长的抖动。
   */
  const FIRST_CALL_DRIFT = 4_000;
  /** 绝对上限 = 硬上限 + 单 Run 增量 48K + 最后一条 tool 8K + 最终回复 8K（ADR-0242 §6）。 */
  const ABSOLUTE = YEAR.hardTokens + RUN_INCREMENT + 8_000 + 8_000;
  const DATE = /\d{4}-\d{2}-\d{2}/;

  /** 一个合成 Run 拆成热尾行：只留用户 / 助手正文（读 / 写 / 网页 tool 不灌，污染与回执在别的用例）；Routine 前补一行触发语。 */
  function rowsOf(run: YearThread["runs"][number]) {
    const rows: SeedRow[] = [];
    let index = 0;
    const push = (role: "user" | "assistant", text: string) =>
      rows.push({ id: `${run.runId}-${String((index += 1))}`, role, text });
    if (run.source === "routine")
      push("user", `（定时任务：早报，第 ${String(run.day)} 天）${MARK}`);
    for (const item of run.items) {
      if (item.kind === "user") {
        if (rows.at(-1)?.role === "user") push("assistant", "好的。");
        push("user", `${item.text}${MARK}`);
      } else if (item.kind === "assistant") {
        if (rows.length === 0 || rows.at(-1)?.role === "assistant") push("user", `继续${MARK}`);
        push("assistant", item.text);
      }
    }
    return rows;
  }

  /**
   * 回放一天：Routine 与聊天按时间序灌进热尾，每个用户 Run 的最后一句用户话经 WS 真发（真管线：首调前判硬上限、同步压缩、投影、主调用）。
   * 返回这天全部主调用的度量。
   */
  async function replayDay(bot: string, client: ChatClient, probe: string, day: number) {
    for (const run of thread.runs.filter((candidate) => candidate.day === day)) {
      const rows = rowsOf(run);
      const lastUser =
        run.source === "user" ? rows.findLastIndex((row) => row.role === "user") : -1;
      if (lastUser === -1) {
        await seedTurns(bot, rows);
        continue;
      }
      await seedTurns(bot, rows.slice(0, lastUser));
      await client.say(run.runId, rows[lastUser]!.text);
    }
    await compactionSettled(bot);
    return (await drainProbe(probe)).main;
  }

  /**
   * 一个吃满单 Run 增量的重 Run（读说明书 10 次）：返回它首调与最大一次调用的度量（测试侧估算）。标准 1 比的峰值要含增量，
   * 否则只比到了首调。
   */
  async function heavyRun(client: ChatClient, probe: string, id: string) {
    await client.say(id, `[tool:get_strategy_guide*10] ${MARK}`);
    const { main } = await drainProbe(probe);
    expect(main.at(-1)!.toolChoice).toBe("none");
    const first = main[0]!.measure.estimatedTokens;
    const peak = Math.max(...main.map((request) => request.measure.estimatedTokens));
    return { first, peak, increment: peak - first };
  }

  /** 一天里最大的那次主调用：请求体字节与测试侧对请求体现算的估算（不取 Run 记的回报，见 SIGLA-2015 决策 1）。 */
  const peakOf = (requests: readonly ProbedRequest[]) => {
    expect(requests.length).toBeGreaterThan(0);
    return {
      tokens: Math.max(...requests.map((request) => request.measure.estimatedTokens)),
      bytes: Math.max(...requests.map((request) => request.measure.bytes)),
    };
  };

  afterEach(async () => {
    await setContextBudget(null);
    await resetStrategy();
  });

  it("真管线压 20 次到第 30 天、灌库 11 个月后再压 2 次：第 30 天与第 365 天的峰值差 ≤ 一个 Run 的增量；摘要与账本的数字都带日期", async () => {
    await setContextBudget({ byok: YEAR });
    await setStrategyGuide(GUIDE);
    const probe = `year-${crypto.randomUUID()}`;
    const bot = await createBot(`[probe:${probe}]`);
    let client = await ChatClient.open(bot);

    // 第一段：第 1–30 天逐日真跑
    let day30 = { tokens: 0, bytes: 0 };
    for (let day = 0; day < 30; day += 1) {
      const main = await replayDay(bot, client, probe, day);
      if (day === 29) day30 = peakOf(main);
    }
    const heavy30 = await heavyRun(client, probe, "heavy-30");
    const firstMonth = (await compactionSnapshot(bot)).records.length;
    expect(firstMonth).toBeGreaterThanOrEqual(20);

    // 第二段：第 31–362 天原文灌进热尾（没有 Run，相当于这 11 个月压缩全停），再逐日真跑最后 3 天
    client.close();
    await bulkSeedTurns(
      bot,
      thread.runs.filter((run) => run.day >= 30 && run.day < 362).flatMap(rowsOf),
    );
    client = await ChatClient.open(bot);
    // 「第 365 天」取最后 3 天全部主调用的峰值：灌库后第一句就该在首调前同步压掉 11 个月，只看最后一天会漏掉那一次
    const lateMonth: ProbedRequest[] = [];
    for (let day = 362; day < 365; day += 1) {
      lateMonth.push(...(await replayDay(bot, client, probe, day)));
    }
    const day365 = peakOf(lateMonth);
    const lastPrelude = lateMonth.at(-1)!.firstUserText;
    const heavy365 = await heavyRun(client, probe, "heavy-365");
    client.close();
    const { records } = await compactionSnapshot(bot);
    // 灌库后第一句同步压掉 11 个月，之后 3 天里至少再压一次
    expect(records.length - firstMonth).toBeGreaterThanOrEqual(2);
    expect(records.every((record) => record["degraded"] === 0)).toBe(true);

    // 标准 1：含一个吃满增量的 Run，两端峰值差不超过一个 Run 的增量（取两端重 Run 实测增量的较小者，不用预算 48K 放水）；
    // 两端首调（增量之前）几乎不涨；峰值都在绝对上限内。替身按估算 × 1.16 回报，换成真实 token 口径同样比。
    const scale = FAKE_PROMPT_TOKENS_PER_ESTIMATE;
    expect(heavy30.increment * scale).toBeGreaterThan(RUN_INCREMENT * 0.8);
    expect(heavy30.increment * scale).toBeLessThanOrEqual(RUN_INCREMENT + 8_000 * scale);
    const peak30 = Math.max(day30.tokens, heavy30.peak);
    const peak365 = Math.max(day365.tokens, heavy365.peak);
    expect(Math.abs(peak365 - peak30)).toBeLessThanOrEqual(
      Math.min(heavy30.increment, heavy365.increment),
    );
    expect(Math.abs(heavy365.first - heavy30.first)).toBeLessThanOrEqual(FIRST_CALL_DRIFT);
    for (const peak of [peak30, peak365]) {
      expect(peak * scale).toBeLessThanOrEqual(ABSOLUTE);
    }

    // 标准 3 结构部分：最新摘要每一条都带日期，无日期 / 实时词带数字的行被删；账本每条带日期，一年里说过的新增约束都在
    const latest = records.at(-1)!;
    const body = String(latest["summary"]);
    const lines = body.split("\n").filter((line) => line.startsWith("- "));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).toMatch(DATE);
    expect(body).toContain("- [2026-01-05] 杠杆超过 5x 的提议先提醒用户");
    expect(body).not.toContain("91234");
    const ledger = JSON.parse(String(latest["ledger_json"])) as {
      entries: { quote: string; date: string }[];
    };
    for (const entry of ledger.entries) expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // 替身摘要逐条报 plants.json 的全部新增约束，每条在它所在那段被压缩时收下（只收一次）
    const added = thread.plants.flatMap((plant) =>
      plant.tags.flatMap((tag) =>
        tag.kind === "constraint" && tag.op === "add" ? [tag.text] : [],
      ),
    );
    expect(added).toHaveLength(9);
    expect([...ledger.entries.map((entry) => entry.quote)].sort()).toEqual([...added].sort());
    // 第 365 天模型收到的前置块：账本条目带日期
    expect(lastPrelude).toMatch(/\[C1 · \d{4}-\d{2}-\d{2}\] 「先说几条规矩/);
    // 22 次真管线压缩 + 两段灌库：超时只当挂死探测，与 longRows（30 个 Run）同档；load ≈ 90–225 / 12 核实测撞 60 s（SIGLA-2321）
  }, 120_000);
});
