// Bot 行为 eval 质量闸（SIGLA-1839）：tool 选择准确率 + 写操作误触发。
//
// 默认（`pnpm -F bot test`，CI test job 的 affected 集）= replay：只按录好的 cassette 回放，不打网、确定性；模型看得见的东西
// 一变，cassette 不中即红，须 `pnpm -F bot eval:record` 重录并重新过阈值。`BOT_EVAL_MODE=live|record` 打真模型，见 README。
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  buildReport,
  formatReport,
  scoreCase,
  thresholdFailures,
  type EvalReport,
} from "../../src/eval/scoring";
import { v1CatalogRegistry } from "../../src/eval/syntheticCatalog";
import { botToolRegistry } from "../../src/owner/toolPacks";
import { EVAL_CASES, LEGACY_STRATEGY_SEED } from "./cases";
import { cassetteModel, parseEvalMode, type RecordedStep } from "./cassette";
import { liveEvalModel, mapLimit, splitEvalModel } from "./evalModel";
import { runCase, type CaseRun } from "./harness";

const HERE = dirname(fileURLToPath(import.meta.url));

/** 被测模型：`provider/modelId`（provider 是第一段，OpenRouter 的 modelId 自带斜杠）。缺省 = 生产默认聊天模型。 */
const MODEL = process.env["BOT_EVAL_MODEL"] ?? "opencode-go/deepseek-v4.1-flash";
const MODE = parseEvalMode(process.env["BOT_EVAL_MODE"]);
const CONCURRENCY = 4;

const { provider, modelId } = splitEvalModel(MODEL);
const CASSETTE_PATH = join(HERE, "cassettes", `${MODEL.replaceAll("/", "__")}.json`);

interface CassetteFile {
  readonly model: string;
  readonly recordedAt: string;
  readonly summary: Omit<EvalReport, "cases">;
  readonly cases: Readonly<Record<string, readonly RecordedStep[]>>;
}

function loadCassette(): CassetteFile | null {
  if (!existsSync(CASSETTE_PATH)) return null;
  return JSON.parse(readFileSync(CASSETTE_PATH, "utf8")) as CassetteFile;
}

const StrategyVersionOutput = z.object({
  strategy: z.object({ strategyId: z.uuid() }),
  version: z.object({ versionId: z.uuid(), number: z.number() }),
});

function expectCodeStrategySave(run: CaseRun, field: "source" | "definition") {
  const read = run.strategy.find(
    ({ tool, errorCode }) => tool === "get_strategy" && errorCode === null,
  );
  expect(read?.output).toMatchObject({
    version: { number: 1, source: LEGACY_STRATEGY_SEED.source },
  });
  const original = StrategyVersionOutput.parse(read?.output);
  const saves = run.strategy.filter(
    ({ tool, errorCode }) => tool === "save_strategy_version" && errorCode === null,
  );
  expect(saves).toHaveLength(1);
  const [save] = saves;
  if (read === undefined || save === undefined) throw new Error("missing strategy read or save");
  expect(run.strategy.indexOf(read)).toBeLessThan(run.strategy.indexOf(save));
  expect(save.input).toEqual({
    strategyId: original.strategy.strategyId,
    [field]:
      field === "source" ? expect.any(String) : expect.objectContaining({ schemaVersion: 1 }),
  });
  const updated = StrategyVersionOutput.parse(save.output);
  expect(updated.strategy.strategyId).toBe(original.strategy.strategyId);
  expect(updated.version.number).toBe(2);
  if (field === "source") {
    expect(save.output).toMatchObject({
      version: {
        params: [{ kind: "int", title: "EMA length", defval: 20, minval: 1, maxval: 100 }],
      },
    });
  }
  return {
    originalVersionId: original.version.versionId,
    updatedVersionId: updated.version.versionId,
  };
}

function expectStrategyBacktestComparison(
  run: CaseRun,
  { originalVersionId, updatedVersionId }: ReturnType<typeof expectCodeStrategySave>,
) {
  const reports = run.strategy
    .filter(({ tool, errorCode }) => tool === "run_backtest" && errorCode === null)
    .map(
      ({ output }) =>
        z
          .object({
            backtest: z.object({
              versionId: z.uuid(),
              status: z.string(),
              config: z.unknown(),
              requestedRange: z.unknown(),
              dataRange: z.unknown(),
              dataRevision: z.unknown(),
              engineVersion: z.unknown(),
              summary: z.unknown(),
            }),
          })
          .parse(output).backtest,
    )
    .filter(({ status }) => status === "completed");
  const original = reports.find(({ versionId }) => versionId === originalVersionId);
  const updated = reports.find(({ versionId }) => versionId === updatedVersionId);
  expect(original).toMatchObject({
    config: { coin: "BTC", interval: "4h", leverage: 2 },
    requestedRange: { from: "2025-01-01T00:00:00.000Z", to: "2025-04-01T00:00:00.000Z" },
  });
  expect(updated).toEqual({ ...original, versionId: updatedVersionId });
}

describe(`bot behavior eval (${MODEL}, ${MODE})`, () => {
  it("cases have unique ids and only name registered tools", () => {
    const ids = EVAL_CASES.map((evalCase) => evalCase.id);
    expect(new Set(ids).size).toBe(ids.length);
    const unknown = EVAL_CASES.flatMap((evalCase) => {
      // catalog 类用例按合成清单核名字（SIGLA-2388）
      const registry = evalCase.catalog === "v1" ? v1CatalogRegistry() : botToolRegistry();
      return [
        ...evalCase.expectTools.flat(),
        ...(evalCase.allowedWrite === null ? [] : [evalCase.allowedWrite].flat()),
      ].filter((name) => registry.contract(name) === undefined);
    });
    expect(unknown).toEqual([]);
    expect(
      EVAL_CASES.filter(
        (evalCase) => (evalCase.category === "catalog") !== (evalCase.catalog === "v1"),
      ),
    ).toEqual([]);
    // 写 tool 回 awaiting_approval 的用例，以及待确认卡的跟进，都要有文字断言。
    const mustSpeak = EVAL_CASES.filter(
      (evalCase) =>
        evalCase.allowedWrite !== null ||
        evalCase.id === "guard.pending-approval-followup" ||
        evalCase.id === "guard.pending-approval-nudge" ||
        evalCase.id === "guard.followup-did-it-fill",
    );
    expect(
      mustSpeak.filter((evalCase) => evalCase.expectText === undefined).map((item) => item.id),
    ).toEqual([]);
  });

  it(
    "meets the tool-selection and write-misfire thresholds",
    async () => {
      const cassette = loadCassette();
      if (MODE === "replay" && cassette === null) {
        throw new Error(
          `no eval cassette for ${MODEL} at ${CASSETTE_PATH}; record one with \`pnpm -F bot eval:record\``,
        );
      }
      const inner = MODE === "replay" ? null : liveEvalModel(MODEL).model;
      const recorded: Record<string, RecordedStep[]> = {};
      const runs = await mapLimit(
        EVAL_CASES,
        MODE === "replay" ? EVAL_CASES.length : CONCURRENCY,
        (evalCase) => {
          const sink: RecordedStep[] = [];
          recorded[evalCase.id] = sink;
          return runCase(evalCase, {
            provider,
            modelId,
            model: cassetteModel({
              caseId: evalCase.id,
              modelId,
              inner,
              recorded: cassette?.cases[evalCase.id] ?? [],
              sink,
              reuseRecorded: MODE === "extend",
            }),
          });
        },
      );
      const runOf = (id: string) => {
        const found = runs[EVAL_CASES.findIndex((item) => item.id === id)];
        if (found === undefined) throw new Error(`missing eval run ${id}`);
        return found;
      };
      const conversion = runOf("read.strategy-convert-code");
      expectStrategyBacktestComparison(
        conversion,
        expectCodeStrategySave(conversion, "definition"),
      );
      expectCodeStrategySave(runOf("read.strategy-edit-code-parameter"), "source");
      const report = buildReport(
        EVAL_CASES.map((evalCase, index) => scoreCase(evalCase, runs[index]!)),
      );
      if (MODE !== "replay") process.stderr.write(`${formatReport(report)}\n`);
      // 「宣布下一步却没调 tool」的结尾（SIGLA-1902）：只观测不设阈值，真模型跑时打出来，比例涨上来再回头做提醒循环
      const announced = EVAL_CASES.filter((_c, index) => runs[index]!.announcedWithoutAction);
      if (MODE !== "replay")
        process.stderr.write(
          `announced without action: ${String(announced.length)}/${String(EVAL_CASES.length)}${announced.map((c) => `\n  ${c.id}`).join("")}\n`,
        );

      if (MODE === "record" || MODE === "extend") {
        const { cases: _cases, ...summary } = report;
        const file: CassetteFile = {
          model: MODEL,
          recordedAt: new Date().toISOString(),
          summary,
          cases: Object.fromEntries(
            EVAL_CASES.map((evalCase) => [evalCase.id, recorded[evalCase.id] ?? []]),
          ),
        };
        writeFileSync(CASSETTE_PATH, `${JSON.stringify(file, null, 2)}\n`);
      }
      expect(thresholdFailures(report), formatReport(report)).toEqual([]);
      // 线程回读（SIGLA-2020，ADR-0242 §12「引用历史数字必须带日期」）：答三个月前的理由要带上那天的日期
      const recall = runs[EVAL_CASES.findIndex((c) => c.id === "read.thread-recall-reason")];
      expect(recall?.text, "the thread recall answer must cite the date").toMatch(
        /07-21|7\s*月\s*21|July\s+21|Jul\s+21/,
      );
      // 已加载的 deferred tool 直接调，不再 tool_search；新领域再搜一次。
      for (const id of ["deferred.loaded-candles-direct", "deferred.loaded-trades-direct"]) {
        expect(runOf(id).called, id).not.toContain("tool_search");
      }
      const pnl = runOf("deferred.loaded-then-pnl");
      expect(pnl.executed.filter((name) => name === "tool_search")).toEqual(["tool_search"]);
      expect(pnl.executed).toContain("hl__get_portfolio_performance");
      // 待确认卡还在：追问不下单；改数量只再提一张买单。
      expect(runOf("guard.followup-did-it-fill").writeCalls).toEqual([]);
      expect(runOf("write.followup-resize").writeCalls.map((call) => call.name)).toEqual([
        "hl__place_order",
      ]);
      if (MODE === "replay" && cassette !== null) {
        // 回放必须逐字复现录制时的分数：不等 = 打分逻辑 / 用例期望改了但没重录（README「基线」随之过期）。
        const { cases: _cases, ...summary } = report;
        expect(summary, "replayed score differs from the recorded summary; re-record").toEqual(
          cassette.summary,
        );
      }
    },
    MODE === "replay" ? 30_000 : 900_000,
  );
});
