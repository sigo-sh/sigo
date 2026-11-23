// 长行线程（SIGLA-2069，ADR-0242「验收」标准 1）：一个 assistant 行装着整个 Run 的 tool 输出，Run 一大，几十行本身就超过硬上限。
// 热尾没有行数下限之后，压缩只按尾部预算切：单次输入始终不超过硬上限，每次压缩把输入拉回软阈值以下，不会每轮都压。
// staging 冒烟（SIGLA-2015）里 51 行下限让输入涨到 160K 才开始压、之后每轮只搬 1 轮，缓存命中从约 95% 掉到约 9%。
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { FAKE_PROMPT_TOKENS_PER_ESTIMATE } from "@sigla/model-access/testing";

import {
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
  setContextBudget,
  setStrategyGuide,
} from "../tests/testing/longThreadKit";

beforeAll(async () => {
  await installKek();
  await openAccess();
  await connectDeepSeek();
});

afterAll(deleteAllBots);

afterEach(async () => {
  await setContextBudget(null);
  await resetStrategy();
});

describe("长行线程（SIGLA-2069）：热尾只按 token 预算切", () => {
  /** BYOK 档覆盖（校验要求 尾部 + 基线 16K < 软 < 硬）：system + tools 约 2.1 万回报，压完约 3.5 万，几个 Run 之后才过软阈值。 */
  const BUDGET = { softTokens: 60_000, hardTokens: 72_000, tailTokens: 12_000 };
  /** 5 千个汉字 ≈ 2.9K token 的说明书：每个 Run 读两次，一行 assistant 约 6K。 */
  const GUIDE = "仓位价格风险杠杆止损".repeat(500);
  const RUNS = 30;
  /** 绝对上限 = 硬上限 + 单 Run 增量 48K + 最后一条 tool 8K + 最终回复 8K（ADR-0242 §6）：Run 内的后续调用带着本 Run 的 tool 输出。 */
  const ABSOLUTE = BUDGET.hardTokens + 48_000 + 8_000 + 8_000;

  it("30 个大 tool 输出的 Run 连跑：每个 Run 首调不超过硬上限，压完回到软阈值以下，压缩次数远少于 Run 数", async () => {
    await setContextBudget({ byok: BUDGET });
    await setStrategyGuide(GUIDE);
    const probe = `rows-${crypto.randomUUID()}`;
    const bot = await createBot(`[probe:${probe}]`);
    const client = await ChatClient.open(bot);
    const scale = FAKE_PROMPT_TOKENS_PER_ESTIMATE;

    /** 全部主调用里最大的一次（回报口径）。 */
    let peak = 0;
    /** 每个 Run 首调的回报口径输入（测试侧对请求体现算的估算 × 替身倍率，不取 Run 记的回报，SIGLA-2015 决策 1）。 */
    const firstCalls: number[] = [];
    /** 每个 Run 结束时累计的压缩次数（软压缩在 Run 之后出摘要、下一个 Run 首调前落盘，落盘的那个 Run 才计上）。 */
    const compactions: number[] = [];
    for (let run = 0; run < RUNS; run += 1) {
      await client.say(`r${String(run)}`, `[tool:get_strategy_guide*2] 第 ${String(run)} 轮`);
      await compactionSettled(bot);
      const { main } = await drainProbe(probe);
      expect(main.length).toBe(3);
      firstCalls.push(main[0]!.measure.estimatedTokens * scale);
      peak = Math.max(peak, ...main.map((request) => request.measure.estimatedTokens * scale));
      compactions.push((await compactionSnapshot(bot)).records.length);
    }
    client.close();

    // 行确实长：一个 Run 的增量（首调之间的差）约 6K，25 个 Run 的热尾就有约 15 万
    expect(firstCalls[1]! - firstCalls[0]!).toBeGreaterThan(5_000);
    // 单次输入有上限：压缩在首调前（硬）或 Run 之后（软）完成，任何一个 Run 的首调都不超过硬上限
    for (const tokens of firstCalls) expect(tokens).toBeLessThanOrEqual(BUDGET.hardTokens);
    // Run 内后续调用多出的只有本 Run 的 tool 输出，不超过绝对上限
    expect(peak).toBeLessThanOrEqual(ABSOLUTE);
    // 每次压缩搬走的量够：压缩落盘的那个 Run，首调回到软阈值以下
    for (let run = 1; run < RUNS; run += 1) {
      if (compactions[run]! > compactions[run - 1]!) {
        expect(firstCalls[run]!).toBeLessThan(BUDGET.softTokens);
      }
    }
    // 缓存命中不塌：前缀只在压缩时断，压缩次数就是断前缀的次数——不是每轮都压（每次压完要攒好几个 Run 才再过软阈值）
    const total = compactions.at(-1)!;
    expect(total).toBeGreaterThanOrEqual(3);
    expect(total).toBeLessThanOrEqual(RUNS / 3);
  }, 120_000);
});
