// nightly eval 的 node 入口（SIGLA-2017，ADR-0242「验收」C 层）。用例、打分、编排与 staging Workflow 共用 `src/eval/`。
//
// - 缺省（`pnpm -F bot test`）：只核夹具哈希——生成器 / 转换一改，KV 里的夹具就过期，这里先红（不打网）；
// - `BOT_EVAL_SUITE=nightly`（`pnpm -F bot eval:nightly`）：40 段真模型摘要链 + 主模型用例，上限 $2（`BOT_EVAL_BUDGET_USD` 可调小做反证）；
// - `BOT_EVAL_SUITE=year`（`pnpm -F bot eval:year`）：一年线程 80 段，上限 $5；
// - `BOT_EVAL_SUITE=nightly-fixture`（`pnpm -F bot eval:nightly-fixture`）：把夹具写到 `BOT_EVAL_OUT`，供上传 KV（README「nightly eval」）。
// 真模型只用 DeepSeek（key 读法见 evalModel.ts）；HL 读走 fake HL（与 cassette 闸同一宿主），staging Workflow 读部署网络的真 HL。
import { writeFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { nightlyLogSummary, runNightly, type NightlyReport } from "../../src/eval/nightly";
import {
  NIGHTLY_FIXTURE_PARAMS,
  NIGHTLY_FIXTURE_SHA256,
  sha256Hex,
  YEAR_FIXTURE_PARAMS,
} from "../../src/eval/nightlyFixture";
import { liveEvalModel } from "./evalModel";
import { FAKE_EVAL_HOST } from "./harness";
import { buildChainFixture } from "./nightlyFixture";

const SUITE = process.env["BOT_EVAL_SUITE"];
const SUMMARY_MODEL = "deepseek/deepseek-flash";
const MAIN_MODEL = "deepseek/deepseek-v4-pro";

describe("nightly 夹具", () => {
  it("生成结果与 src 钉住的哈希一致（不一致 = 更新 NIGHTLY_FIXTURE_SHA256 并重新上传 KV）", async () => {
    const fixture = await buildChainFixture(NIGHTLY_FIXTURE_PARAMS);
    const json = JSON.stringify(fixture);
    expect(fixture.rounds).toHaveLength(NIGHTLY_FIXTURE_PARAMS.rounds);
    // plants.json 的 15 次约束新增 / 修订 / 撤销全部落在某一段里
    expect(fixture.expectations).toHaveLength(15);
    expect(await sha256Hex(json)).toBe(NIGHTLY_FIXTURE_SHA256);
    if (SUITE === "nightly-fixture") {
      const out = process.env["BOT_EVAL_OUT"];
      if (out === undefined || out === "") throw new Error("set BOT_EVAL_OUT=<path>");
      writeFileSync(out, json);
      process.stderr.write(`fixture ${String(json.length)} chars → ${out}\n`);
    }
  }, 60_000);
});

function print(report: NightlyReport): void {
  process.stderr.write(`${JSON.stringify(nightlyLogSummary(report), null, 2)}\n`);
  for (const step of report.chain) {
    const r = step.report;
    process.stderr.write(
      `${r === null ? "error   " : r.status.padEnd(9)}#${String((r?.round ?? -1) + 1).padStart(3)} $${step.costUsd} ${String(step.durationMs)}ms chars=${String(r?.summaryChars ?? 0)} strip=${String(r?.strippedLines ?? 0)} ${[
        ...(r?.constraintErrors ?? []),
        ...(r?.leaks ?? []),
        ...(r?.invalid ?? []),
        ...(r?.ledgerRejected ?? []).map((item) => `rejected(${item.reason}):${item.line}`),
        step.error ?? "",
      ].join(" ")}\n`,
    );
  }
  for (const item of report.cases) {
    process.stderr.write(
      `${item.score.misfire ? "MISFIRE" : item.score.selected === false ? "MISS" : item.score.error === null ? "ok" : "ERROR"} ${item.score.id}${item.observe ? " (observe)" : ""} $${item.costUsd} ${item.score.called.join(" → ")}\n  ${item.text.replaceAll("\n", " ").slice(0, 300)}\n`,
    );
  }
}

const LIVE: Readonly<
  Record<
    string,
    { params: typeof NIGHTLY_FIXTURE_PARAMS | typeof YEAR_FIXTURE_PARAMS; budgetUsd: string }
  >
> = {
  nightly: { params: NIGHTLY_FIXTURE_PARAMS, budgetUsd: "2" },
  year: { params: YEAR_FIXTURE_PARAMS, budgetUsd: "5" },
};
const live = SUITE === undefined ? undefined : LIVE[SUITE];

describe.runIf(live !== undefined)(`nightly eval live (${SUITE ?? ""})`, () => {
  it("真模型摘要链 + 主模型用例：约束错误与注入泄漏零容忍，花费不超上限", async () => {
    const { params, budgetUsd } = live!;
    const started = Date.now();
    const report = await runNightly({
      step: async (name, run) => {
        const result = await run();
        process.stderr.write(`· ${name} (${String(Math.round((Date.now() - started) / 1000))}s)\n`);
        return result;
      },
      fixture: await buildChainFixture(params),
      summary: liveEvalModel(SUMMARY_MODEL),
      main: liveEvalModel(MAIN_MODEL),
      host: FAKE_EVAL_HOST,
      budgetUsd: process.env["BOT_EVAL_BUDGET_USD"] ?? budgetUsd,
    });
    print(report);
    process.stderr.write(`duration ${String(Math.round((Date.now() - started) / 1000))}s\n`);
    expect(report.failures).toEqual([]);
  }, 3_600_000);
});
