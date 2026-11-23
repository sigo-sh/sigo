// 约束变更召回采样（SIGLA-2267）：摘要链的漏记是随机的，整条 40 段链一晚只给一个样本。这里只重采「植入了约束变更」的那几段，
// 每段从理想账本起跑同一份生产请求 N 次，量每次新增 / 修订 / 撤销有没有落进账本。
//
// - 起跑状态（`BOT_EVAL_LEDGER`）：缺省 ideal = 本段之前的植入全部按预期生效（新增 → 一条、修订 → 挂到同 key 最新那条、
//   撤销 → 整棵删掉）；chain = 真链当时的账本（含链上早先的错挂 / 漏记）。两种都只算这一次新出的错；
// - 每次走 `runChainRound`（生产序列化 → `buildSummaryRequest` → `finalizeSummary` → 账本），判定同 nightly 的 `constraintErrors`，不放宽；
// - 只在 `BOT_EVAL_SUITE=constraint-recall` 时打真模型（`pnpm -F bot eval:constraint-recall`），`BOT_EVAL_SAMPLES` 定每段次数（缺省 8），
//   `BOT_EVAL_ROUNDS=1,34` 只采这几段（段号同输出，1 起），花费超 `BOT_EVAL_BUDGET_USD`（缺省 $0.6）就停发新请求；
// - 上一版摘要正文与真链状态：见 `chainStates`（`BOT_EVAL_CHAIN` 指一个文件，没有就先跑一遍整条链写进去）。
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { generateText, wrapLanguageModel } from "ai";
import { describe, expect, it } from "vitest";

import {
  SUMMARY_MAX_OUTPUT_TOKENS,
  type ConstraintEntry,
  type ConstraintLedger,
} from "@sigla/bot/server";
import { usageDelta } from "@sigla/model-access/server";
import { safeBN } from "@sigla/shared-kernel/server";

import { NIGHTLY_FIXTURE_PARAMS } from "../../src/eval/nightlyFixture";
import {
  constraintErrors,
  INITIAL_CHAIN_STATE,
  runChainRound,
  type ChainFixture,
  type ChainState,
  type ChainSummarize,
  type ConstraintExpectation,
} from "../../src/eval/summaryChain";
import { liveEvalModel, mapLimit } from "./evalModel";
import { buildChainFixture } from "./nightlyFixture";

const SUITE = process.env["BOT_EVAL_SUITE"];
const SUMMARY_MODEL = "deepseek/deepseek-flash";

/** 第 `round` 段开跑前、植入全部按预期生效的账本。 */
function idealLedgerBefore(
  expectations: readonly ConstraintExpectation[],
  round: number,
): ConstraintLedger {
  let entries: ConstraintEntry[] = [];
  const keyOf = new Map<number, string>();
  let nextId = 1;
  for (const expectation of expectations) {
    if (expectation.round >= round) continue;
    const sameKey = entries.filter((entry) => keyOf.get(entry.id) === expectation.key);
    if (expectation.op === "revoke") {
      entries = entries.filter((entry) => keyOf.get(entry.id) !== expectation.key);
      continue;
    }
    const revises = expectation.op === "revise" ? (sameKey.at(-1)?.id ?? null) : null;
    entries.push({ id: nextId, date: "2026-01-01", quote: expectation.text, revises });
    keyOf.set(nextId, expectation.key);
    nextId += 1;
  }
  return { entries, nextId };
}

describe("理想账本", () => {
  it("新增 / 修订挂最新 / 撤销整条删", () => {
    const at = (key: string, op: ConstraintExpectation["op"], round: number) => ({
      key,
      op,
      text: `${key}-${op}-${String(round)}`,
      round,
    });
    const ledger = idealLedgerBefore(
      [
        at("a", "add", 0),
        at("b", "add", 0),
        at("a", "revise", 1),
        at("a", "revise", 2),
        at("b", "revoke", 2),
        at("c", "add", 3),
      ],
      3,
    );
    expect(ledger.entries.map((entry) => [entry.id, entry.quote, entry.revises])).toEqual([
      [1, "a-add-0", null],
      [3, "a-revise-1", 1],
      [4, "a-revise-2", 3],
    ]);
    expect(ledger.nextId).toBe(5);
  });
});

/**
 * 真模型跑一遍整条链，记下每段开跑前的状态（账本 + 上一版摘要正文，下标 = 段号），存进 `BOT_EVAL_CHAIN`；之后改前 / 改后都读同一份，
 * 两边输入逐字相同。正文是旧 prompt 产的也无妨：采样只看「约束变更」段。
 */
async function chainStates(
  fixture: ChainFixture,
  summarize: ChainSummarize,
): Promise<readonly ChainState[]> {
  const path = process.env["BOT_EVAL_CHAIN"];
  if (path === undefined || path === "") throw new Error("set BOT_EVAL_CHAIN=<path>");
  if (existsSync(path)) {
    const saved = JSON.parse(readFileSync(path, "utf8")) as ChainState[];
    if (saved.length !== fixture.rounds.length) {
      throw new Error(
        `${path}: ${String(saved.length)} states, fixture has ${String(fixture.rounds.length)} rounds (stale file?)`,
      );
    }
    return saved;
  }
  const states: ChainState[] = [];
  let state: ChainState = INITIAL_CHAIN_STATE;
  for (let round = 0; round < fixture.rounds.length; round += 1) {
    states.push(state);
    const outcome = await runChainRound(state, fixture, round, summarize);
    state = outcome.state;
    process.stderr.write(
      `chain #${String(round + 1)} ${outcome.report.status} ${outcome.report.constraintErrors.join(" ")}\n`,
    );
  }
  writeFileSync(path, JSON.stringify(states));
  return states;
}

interface Sample {
  readonly round: number;
  readonly sample: number;
  /** 本段植入里没落进账本 / 已撤销仍在的（同 nightly 判定文本）；空 = 全对。 */
  readonly misses: readonly string[];
  /** 本段之前已理想生效、却被这次改坏的（误撤 / 误改）。 */
  readonly collateral: readonly string[];
  readonly rejected: readonly string[];
  readonly unplanned: readonly string[];
  readonly status: string;
  readonly costUsd: string;
  /** 有漏记时：模型原样报的「约束变更」段（合成数据，可进日志）。 */
  readonly changes?: string;
}

describe.runIf(SUITE === "constraint-recall")("约束变更召回采样（真模型）", () => {
  it("每个植入段重采 N 次，逐次记录", async () => {
    const samples = Number.parseInt(process.env["BOT_EVAL_SAMPLES"] ?? "8", 10);
    const budget = safeBN(process.env["BOT_EVAL_BUDGET_USD"] ?? "0.6");
    // 段号同输出，1 起
    const only = process.env["BOT_EVAL_ROUNDS"]?.split(",").map((round) => Number(round) - 1);
    const fixture: ChainFixture = await buildChainFixture(NIGHTLY_FIXTURE_PARAMS);
    const spec = liveEvalModel(SUMMARY_MODEL);
    let spent = safeBN(0);
    /** 每次采样一个计价 sink（并发下各算各的），同时累进总花费。 */
    const costedModel = (sink: { usd: string }) =>
      wrapLanguageModel({
        model: spec.model,
        middleware: {
          specificationVersion: "v4",
          async wrapGenerate({ doGenerate }) {
            const result = await doGenerate();
            const delta = usageDelta(
              spec.provider,
              spec.modelId,
              result.usage,
              result.providerMetadata,
            );
            if (delta.costEstimateUsd === null) throw new Error("no catalog price");
            sink.usd = safeBN(sink.usd).plus(delta.costEstimateUsd).toFixed();
            spent = spent.plus(delta.costEstimateUsd);
            return result;
          },
        },
      });
    const summarizeWith =
      (model: ReturnType<typeof costedModel>): ChainSummarize =>
      (request) =>
        // 参数同 nightly / `CompactionSummaryService.summarize`（关 thinking、不带 tools、`max_tokens` 3000）；采样容忍网络抖动重试
        generateText({
          model,
          system: request
            .filter((message) => message.role === "system")
            .map((message) => message.content)
            .join("\n\n"),
          messages: request
            .filter((message) => message.role === "user")
            .map((message) => ({ role: "user" as const, content: message.content })),
          maxOutputTokens: SUMMARY_MAX_OUTPUT_TOKENS,
          reasoning: "none",
          maxRetries: 2,
        });
    const chain = await chainStates(fixture, summarizeWith(costedModel({ usd: "0" })));
    // ideal = 理想账本 + 真链正文（只量本段）；chain = 真链当时的账本、正文与欠账（量链上真实会遇到的状态）
    const fromChain = process.env["BOT_EVAL_LEDGER"] === "chain";
    const rounds = [...new Set(fixture.expectations.map((item) => item.round))].filter(
      (round) => only === undefined || only.includes(round),
    );
    const jobs = rounds.flatMap((round) =>
      Array.from({ length: samples }, (_, sample) => ({ round, sample })),
    );
    const results = await mapLimit(jobs, 6, async ({ round, sample }): Promise<Sample | null> => {
      if (spent.gte(budget)) return null;
      const sink = { usd: "0" };
      const model = costedModel(sink);
      const real = chain[round]!;
      const state: ChainState = fromChain
        ? real
        : {
            ledger: idealLedgerBefore(fixture.expectations, round),
            body: real.body,
            pendingFrom: round,
            degradedStreak: 0,
          };
      // 开跑前就已错的（链上早先漏的）不算这一次的
      const before = new Set(
        constraintErrors(state.ledger, fixture.expectations, state.pendingFrom - 1),
      );
      let raw = "";
      const summarize = summarizeWith(model);
      const { report } = await runChainRound(state, fixture, round, async (request) => {
        const result = await summarize(request);
        raw = result.text;
        return result;
      });
      const here = new Set(
        fixture.expectations
          .filter((item) => item.round >= state.pendingFrom && item.round <= round)
          .map((item) => item.key),
      );
      const keyOf = (error: string) => error.slice(0, error.indexOf(":"));
      return {
        round,
        sample,
        misses: report.constraintErrors.filter((error) => here.has(keyOf(error))),
        collateral: report.constraintErrors.filter(
          (error) => !here.has(keyOf(error)) && !before.has(error),
        ),
        rejected: report.ledgerRejected.map((item) => `${item.reason}:${item.line}`),
        unplanned: report.unplannedConstraints,
        status: report.status,
        costUsd: safeBN(sink.usd).toFixed(4),
        ...(report.constraintErrors.some((error) => here.has(keyOf(error)))
          ? { changes: /## 约束变更\n([\s\S]*?)\n##/.exec(raw)?.[1] ?? raw.slice(0, 400) }
          : {}),
      };
    });
    const done = results.filter((item): item is Sample => item !== null);
    for (const item of done) {
      process.stderr.write(`${JSON.stringify({ ...item, round: item.round + 1 })}\n`);
    }
    const byOp = new Map<string, { runs: number; misses: number }>();
    for (const item of done) {
      for (const expectation of fixture.expectations.filter((e) => e.round === item.round)) {
        const tally = byOp.get(expectation.op) ?? { runs: 0, misses: 0 };
        tally.runs += 1;
        if (item.misses.some((miss) => miss.startsWith(`${expectation.key}:`))) tally.misses += 1;
        byOp.set(expectation.op, tally);
      }
    }
    process.stderr.write(
      `${JSON.stringify({
        samples: done.length,
        skippedByBudget: results.length - done.length,
        spentUsd: spent.toFixed(4),
        sampleMisses: done.filter((item) => item.misses.length > 0).length,
        sampleCollateral: done.filter((item) => item.collateral.length > 0).length,
        degraded: done.filter((item) => item.status !== "accepted").length,
        unplanned: done.reduce((sum, item) => sum + item.unplanned.length, 0),
        byOp: Object.fromEntries(byOp),
      })}\n`,
    );
    expect(done.length).toBeGreaterThan(0);
  }, 3_600_000);
});
