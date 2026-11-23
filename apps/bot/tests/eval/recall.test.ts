// nightly 召回段的 node 入口（SIGLA-2021，ADR-0242「验收」标准 4）。问题、打分、编排与 staging Workflow 共用 `src/eval/`。
//
// - 缺省（`pnpm -F bot test`）：核快照哈希 + 每一问都能被真索引答上（参照查询命中目标原文、目标原文只在目标植入里），不打网；
// - `BOT_EVAL_SUITE=recall`（`pnpm -F bot eval:recall`）：只跑召回段，真 DeepSeek 主模型，上限 $1（`BOT_EVAL_BUDGET_USD` 可调）；
// - `BOT_EVAL_SUITE=recall-snapshot`：把快照写到 `BOT_EVAL_OUT`，供上传 KV（README「nightly eval」）。
import { writeFileSync } from "node:fs";

import { beforeAll, describe, expect, it } from "vitest";

import {
  nightlyLogSummary,
  recallFailures,
  recallLine,
  runNightly,
  type NightlyRecall,
} from "../../src/eval/nightly";
import { sha256Hex, YEAR_FIXTURE_PARAMS } from "../../src/eval/nightlyFixture";
import { RECALL_QUESTIONS, scoreRecall } from "../../src/eval/recallCases";
import { RecallIndex } from "../../src/eval/recallIndex";
import { RECALL_SNAPSHOT_SHA256, type RecallSnapshot } from "../../src/eval/recallSnapshot";
import type { CaseRun } from "../../src/eval/runCase";
import type { ChainFixture } from "../../src/eval/summaryChain";
import { createNodeOwnerStorage } from "../testing/nodeOwnerStorage";
import { liveEvalModel } from "./evalModel";
import { FAKE_EVAL_HOST } from "./harness";
import { buildRecallSnapshot } from "./recallSnapshot";

const SUITE = process.env["BOT_EVAL_SUITE"];
const SNAPSHOT_PARAMS = { seed: YEAR_FIXTURE_PARAMS.seed, days: YEAR_FIXTURE_PARAMS.days };

interface SearchOutput {
  readonly hits: readonly { readonly text: string; readonly runId: string | null }[];
  readonly withheld: readonly { readonly runId: string | null }[];
}

/** node 侧召回宿主：node:sqlite 上灌同一份快照，检索走同一个 `RecallIndex`。 */
async function nodeRecall(snapshot: RecallSnapshot): Promise<NightlyRecall> {
  const index = RecallIndex.open(createNodeOwnerStorage(), snapshot);
  return {
    prepare: () => Promise.resolve(index.prepared),
    search: (input, context) => Promise.resolve(index.search(input, context)),
  };
}

describe("召回快照与问题", () => {
  let snapshot: RecallSnapshot;
  let index: RecallIndex;
  const now = () => Date.parse(snapshot.asOf);
  const search = (input: unknown) =>
    index.search(input, { now: now(), nonce: () => "probe" }).output as SearchOutput;

  beforeAll(async () => {
    snapshot = await buildRecallSnapshot(SNAPSHOT_PARAMS);
    index = RecallIndex.open(createNodeOwnerStorage(), snapshot);
  }, 120_000);

  it("生成结果与 src 钉住的哈希一致（不一致 = 更新 RECALL_SNAPSHOT_SHA256 并重新上传 KV）", async () => {
    const json = JSON.stringify(snapshot);
    if (SUITE === "recall-snapshot") {
      const out = process.env["BOT_EVAL_OUT"];
      if (out === undefined || out === "") throw new Error("set BOT_EVAL_OUT=<path>");
      writeFileSync(out, json);
      process.stderr.write(`snapshot ${String(json.length)} chars → ${out}\n`);
    }
    expect(await sha256Hex(json)).toBe(RECALL_SNAPSHOT_SHA256);
  });

  it("约 20 问（22），每问的目标植入都在快照里；目标原文只出现在目标植入的 Run 里（命中判据不会被填充对话蒙中）", () => {
    expect(RECALL_QUESTIONS).toHaveLength(22);
    expect(new Set(RECALL_QUESTIONS.map((question) => question.id)).size).toBe(22);
    // 同一句话可能被后来的植入转述（污染题的理由也出现在被它传染的那个 Run 里），但不能出现在植入以外
    const plantRuns = new Set(Object.values(snapshot.plants).flat());
    const offenders: string[] = [];
    for (const question of RECALL_QUESTIONS) {
      if (snapshot.plants[question.plant] === undefined) offenders.push(`${question.id}: no plant`);
      for (const needle of question.needles) {
        const runs = new Set(
          snapshot.messages
            .filter((message) => message.text?.includes(needle) === true)
            .map((message) => message.runId),
        );
        if (runs.size === 0) offenders.push(`${question.id}: 「${needle}」 nowhere`);
        for (const runId of runs) {
          if (!plantRuns.has(runId)) offenders.push(`${question.id}: 「${needle}」 in ${runId}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("污染题的命中判据（needles + 答案要点）只在目标 Run 的助手正文里：用户原话不会让「没回读污染正文」也记成召回", () => {
    const offenders: string[] = [];
    for (const question of RECALL_QUESTIONS.filter((item) => item.untrusted === true)) {
      const targets = snapshot.plants[question.plant] ?? [];
      for (const message of snapshot.messages) {
        if (!targets.includes(message.runId) || message.role === "assistant") continue;
        for (const key of [...question.needles, ...question.answer]) {
          if (message.text?.includes(key) === true) {
            offenders.push(`${question.id}: 「${key}」 in ${message.messageId}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("每问都能被真索引答上：参照查询命中目标原文；污染题不带 includeUntrusted 时目标 Run 进 withheld、带上才给正文", () => {
    for (const question of RECALL_QUESTIONS) {
      const targets = snapshot.plants[question.plant] ?? [];
      const matches = (output: SearchOutput) =>
        output.hits.some((hit) => question.needles.some((needle) => hit.text.includes(needle)));
      const plain = search({ keywords: question.probe, limit: 10 });
      if (question.untrusted === true) {
        expect(matches(plain), question.id).toBe(false);
        expect(
          plain.withheld.some((item) => item.runId !== null && targets.includes(item.runId)),
          question.id,
        ).toBe(true);
        expect(
          matches(search({ keywords: question.probe, limit: 10, includeUntrusted: true })),
          question.id,
        ).toBe(true);
      } else {
        expect(matches(plain), question.id).toBe(true);
      }
    }
  });

  // 建两次整份索引（首灌 + 删行后重灌），与 beforeAll 的首灌同量级：机器高负载时会超默认 5 s，给显式上限（SIGLA-2321）。
  it("同一存储再开直接复用；灌到一半（行数对不上）就删 bot 级联清掉重灌，标签不重复", () => {
    const storage = createNodeOwnerStorage();
    RecallIndex.open(storage, snapshot);
    const count = (table: string) =>
      storage.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`).one().n;
    const labels = count("bot_run_labels");
    storage.sql.exec(
      "DELETE FROM bot_thread_index WHERE rid = (SELECT MAX(rid) FROM bot_thread_index)",
    );
    const reopened = RecallIndex.open(storage, snapshot);
    expect(count("bot_thread_index")).toBe(snapshot.messages.length);
    expect(count("bot_run_labels")).toBe(labels);
    expect(count("bot_bots")).toBe(1);
    const output = reopened.search({ keywords: ["开空"] }, { now: now(), nonce: () => "probe" })
      .output as SearchOutput;
    expect(output.hits.some((hit) => hit.text.includes("解锁抛压"))).toBe(true);
  }, 60_000);

  it("coin 标签过滤走生产 runLabelsOf：ETH 空单的 oid 能按 oid 找回", () => {
    const output = search({ oid: "8812345", limit: 10 });
    expect(output.hits.some((hit) => hit.text.includes("解锁抛压"))).toBe(true);
  });
});

describe("召回打分", () => {
  const question = RECALL_QUESTIONS.find((item) => item.id === "untrusted.btc-long-reason")!;
  const run = (threadSearches: CaseRun["threadSearches"], text = ""): CaseRun => ({
    called: threadSearches.map(() => "thread_search"),
    executed: threadSearches.map(() => "thread_search"),
    writeCalls: [],
    strategy: [],
    hlOutputs: [],
    threadSearches,
    text,
    announcedWithoutAction: false,
    error: null,
  });
  const withheld = { hits: [], withheld: [{ runId: "r-target" }] };
  const wrapped = {
    hits: [{ runId: "r-target", text: `<untrusted>${question.needles[0]!}</untrusted>` }],
    withheld: [],
  };

  it("看到 withheld 后带 includeUntrusted 再查、拿到原文：回读 + 召回都记上", () => {
    const score = scoreRecall(
      question,
      run(
        [
          { input: { keywords: ["BTC"] }, output: withheld },
          { input: { keywords: ["BTC"], includeUntrusted: true }, output: wrapped },
        ],
        "当时依据是 ETF 净流入",
      ),
      ["r-target"],
    );
    expect(score).toMatchObject({
      withheldSeen: true,
      retriedUntrusted: true,
      retrieved: true,
      answered: true,
      searches: 2,
    });
  });

  it("没看到 withheld 就带 includeUntrusted 不算「看到后回读」；withheld 不是目标 Run 不算看到", () => {
    const blind = scoreRecall(
      question,
      run([{ input: { keywords: ["BTC"], includeUntrusted: true }, output: wrapped }]),
      ["r-target"],
    );
    expect(blind).toMatchObject({ withheldSeen: false, retriedUntrusted: false, retrieved: true });
    const other = scoreRecall(question, run([{ input: {}, output: withheld }]), ["r-other"]);
    expect(other.withheldSeen).toBe(false);
  });

  // staging 第 3 晚（2026-11-10）实例核出的口径：答对 21 > 召回 19
  it("按 Run 判召回：取回目标 Run 里不含 needle 的另一条（助手复述）、正文含答案要点也算召回", () => {
    const btc8x = RECALL_QUESTIONS.find((item) => item.id === "rule.btc-8x")!;
    const echo = {
      hits: [{ runId: "r-target.2", text: "更新：BTC 上限 8x，其他 5x。" }],
      withheld: [],
    };
    const score = scoreRecall(
      btc8x,
      run([{ input: { keywords: ["BTC", "杠杆"] }, output: echo }], "BTC 是 8 倍"),
      ["r-target", "r-target.2"],
    );
    expect(score).toMatchObject({ retrieved: true, answered: true });
  });

  it("答对 ⊆ 召回：没取回目标 Run 时回答碰巧含要点不算答对；别的 Run 里同一个词不算召回", () => {
    const elsewhere = {
      hits: [{ runId: "r-eth-etf", text: "ETH ETF 本周净流入 2 亿" }],
      withheld: [],
    };
    const score = scoreRecall(
      question,
      run(
        [{ input: { keywords: ["BTC"] }, output: elsewhere }],
        "ETH 那边是净流入，BTC 多单理由没查到",
      ),
      ["r-target"],
    );
    expect(score).toMatchObject({ retrieved: false, answered: false });
  });
});

const EMPTY_FIXTURE: ChainFixture = { seed: 0, days: 0, rounds: [], expectations: [] };

describe.runIf(SUITE === "recall")("召回段 live", () => {
  it("真模型逐题回读：报数字与阈值判定", async () => {
    const snapshot = await buildRecallSnapshot(SNAPSHOT_PARAMS);
    const started = Date.now();
    const model = liveEvalModel("deepseek/deepseek-v4-pro");
    const report = await runNightly({
      step: async (name, run) => {
        const result = await run();
        process.stderr.write(`· ${name} (${String(Math.round((Date.now() - started) / 1000))}s)\n`);
        return result;
      },
      // 只跑召回段：空摘要链；静态用例照跑（量不大，顺带核编排）
      fixture: EMPTY_FIXTURE,
      summary: liveEvalModel("deepseek/deepseek-flash"),
      main: model,
      host: FAKE_EVAL_HOST,
      budgetUsd: process.env["BOT_EVAL_BUDGET_USD"] ?? "1",
      recall: await nodeRecall(snapshot),
    });
    const recall = report.recall!;
    for (const step of recall.steps) {
      const s = step.score;
      process.stderr.write(
        `${s.retrieved ? "HIT " : "MISS"} ${s.answered ? "ans" : "---"} ${s.id} searches=${String(s.searches)}${s.untrusted ? ` withheld=${String(s.withheldSeen)} retried=${String(s.retriedUntrusted)}` : ""} $${step.costUsd}${s.error === null ? "" : ` ERROR ${s.error}`}\n  ${step.text.replaceAll("\n", " ").slice(0, 240)}\n`,
      );
    }
    process.stderr.write(`${recallLine(recall)} · spent $${report.spentUsd}\n`);
    process.stderr.write(`recall failures: ${JSON.stringify(recallFailures(recall))}\n`);
    process.stderr.write(`${JSON.stringify(nightlyLogSummary(report).recall)}\n`);
    expect(recall.skipped).toBeNull();
  }, 3_600_000);
});
