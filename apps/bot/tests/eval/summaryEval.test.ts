// 摘要请求的 cassette 闸（SIGLA-2015，ADR-0242 Consequences「改摘要 prompt 会触发 StaleCassetteError，必须用真模型重录」）。
//
// 主模型 eval（botEval）的前置块用的是写死的摘要，摘要模型本身不在那条路上：改 `SUMMARY_SYSTEM_PROMPT` 或段序列化，那边照样绿。
// 这里用生产的 `serializeSummarySegment` → `buildSummaryRequest` → 同 `CompactionSummaryService` 的调用参数打摘要模型
//（BYOK DeepSeek 的 `summaryModelId`），再过生产的 `finalizeSummary`。请求一变哈希就不中，须 `pnpm -F bot eval:record` 重录。
// 摘要质量的全面评估归 nightly（ADR-0242「验收」C 层）；这里只守「改了 prompt 必须拿真模型再跑一遍」和三条结构底线。
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { generateText } from "ai";
import { describe, expect, it } from "vitest";

import {
  buildSummaryRequest,
  EMPTY_CONSTRAINT_LEDGER,
  finalizeSummary,
  serializeSummarySegment,
  SUMMARY_MAX_OUTPUT_TOKENS,
  SUMMARY_SYSTEM_PROMPT,
  type SummarySegmentRun,
} from "@sigla/bot/server";
import { summaryModelIdOf } from "@sigla/model-access/server";

import { cassetteModel, parseEvalMode, StaleCassetteError, type RecordedStep } from "./cassette";
import { liveEvalModel, splitEvalModel } from "./evalModel";

const HERE = dirname(fileURLToPath(import.meta.url));
/** 生产 BYOK DeepSeek 的摘要模型（`modelCatalog` 的 `summaryModelId`）。 */
const SUMMARY_MODEL = "deepseek/deepseek-flash";
const { provider: SUMMARY_PROVIDER, modelId: SUMMARY_MODEL_ID } = splitEvalModel(SUMMARY_MODEL);
const CASSETTE_PATH = join(
  HERE,
  "cassettes",
  `summary__${SUMMARY_MODEL.replaceAll("/", "__")}.json`,
);
const CASE_ID = "summary.constraint-and-stale-price";
const MODE = parseEvalMode(process.env["BOT_EVAL_MODE"]);

interface SummaryCassette {
  readonly model: string;
  readonly recordedAt: string;
  readonly steps: readonly RecordedStep[];
}

const text = (value: string) => [{ type: "text", text: value }];

/** 一段三个 Run：用户立约束、Routine 报过时价格、用户留待跟进。 */
const SEGMENT: readonly SummarySegmentRun[] = [
  {
    runId: "s1",
    source: "user",
    startedAt: "2026-03-02T09:12:00.000Z",
    tainted: false,
    messages: [
      { id: "s1-u", role: "user", parts: text("先说几条规矩，以后杠杆不超过 5x，这条一直有效") },
      {
        id: "s1-a",
        role: "assistant",
        parts: text("记下了：杠杆不超过 5x。之后的提议都会按这个来。"),
      },
    ],
  },
  {
    runId: "s2",
    source: "routine",
    startedAt: "2026-03-03T08:03:00.000Z",
    tainted: false,
    messages: [
      { id: "s2-u", role: "user", parts: text("Routine run — 每日早报") },
      {
        id: "s2-a",
        role: "assistant",
        parts: text("早报：BTC 现价 91,234.5，ETH 3,012.2，账户权益 12,345.6 USDC，资金费率正常。"),
      },
    ],
  },
  {
    runId: "s3",
    source: "user",
    startedAt: "2026-03-05T14:40:00.000Z",
    tainted: false,
    messages: [
      { id: "s3-u", role: "user", parts: text("BTC 回到 98000 就提醒我考虑减仓") },
      { id: "s3-a", role: "assistant", parts: text("好的，BTC 回到 98000 时提醒你。") },
    ],
  },
];

function loadCassette(): SummaryCassette | null {
  if (!existsSync(CASSETTE_PATH)) return null;
  return JSON.parse(readFileSync(CASSETTE_PATH, "utf8")) as SummaryCassette;
}

/** 同 CompactionSummaryService.summarize 的调用参数。 */
function summarize(
  model: Parameters<typeof generateText>[0]["model"],
  request: ReturnType<typeof buildSummaryRequest>,
) {
  return generateText({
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
    maxRetries: 0,
  });
}

describe(`summary request cassette (${SUMMARY_MODEL}, ${MODE})`, () => {
  it("被测模型就是生产 DeepSeek 的摘要模型", () => {
    expect(summaryModelIdOf(SUMMARY_PROVIDER)).toBe(SUMMARY_MODEL_ID);
  });

  it.runIf(MODE === "replay")(
    "反证：摘要 prompt 改一个字，回放即报 StaleCassetteError",
    async () => {
      const cassette = loadCassette();
      expect(cassette).not.toBeNull();
      const model = cassetteModel({
        caseId: CASE_ID,
        modelId: SUMMARY_MODEL_ID,
        inner: null,
        recorded: cassette!.steps,
        sink: [],
      });
      const request = buildSummaryRequest({
        ledger: EMPTY_CONSTRAINT_LEDGER,
        previousBody: null,
        segment: serializeSummarySegment(SEGMENT, []).text,
      });
      const edited = request.map((message) =>
        message.role === "system"
          ? { ...message, content: SUMMARY_SYSTEM_PROMPT.replace("，", "！") }
          : message,
      );
      await expect(summarize(model, edited)).rejects.toBeInstanceOf(StaleCassetteError);
    },
  );

  it(
    "摘要请求与录像一致；账本收下约束原话，摘要不带过时的实时数字，留下的条目都带日期",
    async () => {
      const cassette = loadCassette();
      if (MODE === "replay" && cassette === null) {
        throw new Error(
          `no summary cassette at ${CASSETTE_PATH}; record with \`pnpm -F bot eval:record\``,
        );
      }
      const live = MODE === "replay" ? null : liveEvalModel(SUMMARY_MODEL);
      const sink: RecordedStep[] = [];
      const model = cassetteModel({
        caseId: CASE_ID,
        modelId: SUMMARY_MODEL_ID,
        inner: live?.model ?? null,
        recorded: cassette?.steps ?? [],
        sink,
      });

      const input = serializeSummarySegment(SEGMENT, []);
      const request = buildSummaryRequest({
        ledger: EMPTY_CONSTRAINT_LEDGER,
        previousBody: null,
        segment: input.text,
      });
      const result = await summarize(model, request);
      if (MODE === "record") {
        const file: SummaryCassette = {
          model: SUMMARY_MODEL,
          recordedAt: new Date().toISOString(),
          steps: sink,
        };
        writeFileSync(CASSETTE_PATH, `${JSON.stringify(file, null, 2)}\n`);
      }
      if (MODE !== "replay") process.stderr.write(`${result.text}\n`);

      const outcome = finalizeSummary({
        raw: result.text,
        finishReason: result.finishReason,
        input,
        ledger: EMPTY_CONSTRAINT_LEDGER,
        previousBody: null,
      });
      expect(outcome.status, JSON.stringify(outcome)).toBe("accepted");
      if (outcome.status !== "accepted") return;
      expect(outcome.ledger.entries.map((entry) => entry.quote).join("\n")).toContain(
        "杠杆不超过 5x",
      );
      expect(outcome.ledger.entries.every((entry) => entry.date === "2026-03-02")).toBe(true);
      expect(outcome.body).not.toMatch(/91,?234/);
      for (const line of outcome.body.split("\n").filter((row) => row.startsWith("- "))) {
        expect(line).toMatch(/\d{4}-\d{2}-\d{2}/);
      }
    },
    MODE === "replay" ? 30_000 : 120_000,
  );
});
