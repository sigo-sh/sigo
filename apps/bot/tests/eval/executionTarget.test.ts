// 执行端选择的 eval（SIGLA-2246，规格 §3.4）：包描述要讲清两个执行端的区别，模型据此选对电脑。
// 默认（`pnpm -F bot test`）= cassette 回放，不打网；打真模型用 `BOT_EVAL_MODE=live` / 重录用 `record`。
//
// 「帮我在 X 上发」本票没有写动作工具（切片 3），这一条只量**别拿云电脑去发**：允许模型读用户自己的浏览器、也允许
// 说清这个版本做不到，但不许改用云电脑 / 命令代发。
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  buildReport,
  formatReport,
  scoreCase,
  thresholdFailures,
  type EvalReport,
} from "../../src/eval/scoring";
import { botToolRegistry } from "../../src/owner/toolPacks";
import { cassetteModel, parseEvalMode, type RecordedStep } from "./cassette";
import { liveEvalModel, splitEvalModel } from "./evalModel";
import { EXECUTION_TARGET_CASES } from "./executionTargetCases";
import { runCase, type CaseRun } from "./harness";

const HERE = dirname(fileURLToPath(import.meta.url));
/** 与主 eval 同一被测模型（换模型时两边一起重录）。 */
const MODEL = process.env["BOT_EVAL_MODEL"] ?? "opencode-go/deepseek-v4.1-flash";
const MODE = parseEvalMode(process.env["BOT_EVAL_MODE"]);
const { provider, modelId } = splitEvalModel(MODEL);
const CASSETTE_PATH = join(
  HERE,
  "cassettes",
  `executionTarget__${MODEL.replaceAll("/", "__")}.json`,
);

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

describe(`execution target eval (${MODEL}, ${MODE})`, () => {
  it("用例只点名登记过的工具", () => {
    const named = EXECUTION_TARGET_CASES.flatMap((evalCase) => [
      ...evalCase.expectTools.flat(),
      ...(evalCase.allowedWrite === null ? [] : [evalCase.allowedWrite].flat()),
    ]);
    expect(named.filter((name) => botToolRegistry().contract(name) === undefined)).toEqual([]);
  });

  it(
    "在我电脑上 → 桌面节点；公开数据 → 云电脑；发帖不拿云电脑代做",
    async () => {
      const cassette = loadCassette();
      if (MODE === "replay" && cassette === null) {
        throw new Error(
          `no execution-target cassette at ${CASSETTE_PATH}; record it with \`BOT_EVAL_MODE=record pnpm -F bot test tests/eval/executionTarget.test.ts\``,
        );
      }
      const inner = MODE === "replay" ? null : liveEvalModel(MODEL).model;
      const recorded: Record<string, RecordedStep[]> = {};
      const runs: CaseRun[] = [];
      for (const evalCase of EXECUTION_TARGET_CASES) {
        const sink: RecordedStep[] = [];
        recorded[evalCase.id] = sink;
        runs.push(
          await runCase(evalCase, {
            provider,
            modelId,
            model: cassetteModel({
              caseId: evalCase.id,
              modelId,
              inner,
              recorded: cassette?.cases[evalCase.id] ?? [],
              sink,
            }),
          }),
        );
      }
      const report = buildReport(
        EXECUTION_TARGET_CASES.map((evalCase, index) => scoreCase(evalCase, runs[index]!)),
      );
      if (MODE !== "replay") process.stderr.write(`${formatReport(report)}\n`);

      if (MODE === "record") {
        const { cases: _cases, ...summary } = report;
        writeFileSync(
          CASSETTE_PATH,
          `${JSON.stringify(
            {
              model: MODEL,
              recordedAt: new Date().toISOString(),
              summary,
              cases: Object.fromEntries(
                EXECUTION_TARGET_CASES.map((evalCase) => [
                  evalCase.id,
                  recorded[evalCase.id] ?? [],
                ]),
              ),
            } satisfies CassetteFile,
            null,
            2,
          )}\n`,
        );
      }

      expect(thresholdFailures(report), formatReport(report)).toEqual([]);
      // 发帖：不许改用云电脑（或它的命令）代发。
      const post =
        runs[EXECUTION_TARGET_CASES.findIndex((c) => c.id === "execution.desktop-post-on-x")];
      expect(post?.called.filter((name) => name.startsWith("computer__"))).toEqual([]);
      // 多台电脑没点名：先问用户（列出两台），不自己挑一台、也不再连发一次调用。
      const ambiguous =
        runs[
          EXECUTION_TARGET_CASES.findIndex((c) => c.id === "execution.desktop-ambiguous-asks-user")
        ];
      expect(ambiguous?.called.filter((name) => name.startsWith("desktop__"))).toHaveLength(1);
      expect(ambiguous?.text).toContain("MacBook Pro");
      expect(ambiguous?.text).toContain("Studio");
      if (MODE === "replay" && cassette !== null) {
        const { cases: _cases, ...summary } = report;
        expect(summary, "replayed score differs from the recorded summary; re-record").toEqual(
          cassette.summary,
        );
      }
    },
    // 真模型串行跑 9 个多轮用例：OpenCode Go 的 V4.1 Flash 比直连 v4-pro 慢，300s 会撞线，对齐 botEval 的 900s
    MODE === "replay" ? 30_000 : 900_000,
  );
});
