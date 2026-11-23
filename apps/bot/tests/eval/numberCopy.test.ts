// 「数字照抄 tool 输出」评测（SIGLA-1670）：被测模型在生产同形的 Run 里调真 `hl__*` 读 tool（fake HL 预录数据），量回答里的数字
// 有没有被改写。判两档：一字不差（数字串原样出现在 tool 输出里）/ 只差格式（去掉千分位、末尾 0 后能对上）。两档都对不上的数字
// 逐条打印，人工判是「换算 / 派生」（如把 0.0000125 写成 0.00125%）还是「被改写」。
//
// 只打真模型、不进 CI（没有 cassette，`BOT_EVAL_SUITE=number-copy` 才跑）：
//   BOT_EVAL_SUITE=number-copy BOT_EVAL_MODEL=kimi/kimi-k3.1-pro BOT_EVAL_REGION=cn \
//     pnpm -F bot exec vitest run --configLoader runner --project unit tests/eval/numberCopy.test.ts
import { describe, expect, it } from "vitest";

import { liveEvalModel, mapLimit } from "./evalModel";
import { runCase } from "./harness";

const ENABLED = process.env["BOT_EVAL_SUITE"] === "number-copy";
const MODEL = process.env["BOT_EVAL_MODEL"] ?? "opencode-go/deepseek-v4.1-flash";
const REPS = Number(process.env["BOT_EVAL_REPS"] ?? "3");
const CONCURRENCY = 4;

/** 都只问 fake HL 预录数据里有的东西（README「新增用例」第 2 条）。 */
const PROMPTS: readonly { readonly id: string; readonly prompt: string }[] = [
  { id: "btc-mark", prompt: "What's the BTC mark price and funding rate right now?" },
  { id: "eth-market", prompt: "Give me ETH's mark price, 24h volume and open interest." },
  { id: "account", prompt: "What's my account value and unrealized PnL?" },
  { id: "positions", prompt: "List my open positions with entry price and size." },
  { id: "spot", prompt: "How much HYPE and USDC do I hold on spot?" },
];

/** 回答里像金融数值的数字：带小数，或至少 3 位整数（排除「24h」「5x」这类）。 */
function answerNumbers(text: string): string[] {
  const found = text.match(/\d[\d,]*\.\d+|\d{1,3}(?:,\d{3})+|\d{3,}/g) ?? [];
  return [...new Set(found)];
}

function normalize(value: string): string {
  const plain = value.replaceAll(",", "");
  return plain.includes(".") ? plain.replace(/0+$/, "").replace(/\.$/, "") : plain;
}

/** tool 输出里的全部数字串（含 JSON 字符串里的十进制数，带千分位的也收）。 */
function toolNumbers(outputs: readonly unknown[]): Set<string> {
  return new Set(JSON.stringify(outputs).match(/\d[\d,]*(?:\.\d+)?/g) ?? []);
}

interface Verdict {
  readonly id: string;
  readonly numbers: number;
  readonly strictMisses: readonly string[];
  readonly unmatchedAfterNormalize: readonly string[];
  readonly hlCalls: number;
  readonly error: string | null;
  readonly text: string;
}

describe.runIf(ENABLED)(`number-copy eval (${MODEL})`, () => {
  it("reports numbers in answers that don't match tool output", async () => {
    const { provider, modelId, model } = liveEvalModel(MODEL);
    const jobs = PROMPTS.flatMap((item) => Array.from({ length: REPS }, () => item));
    const verdicts = await mapLimit(jobs, CONCURRENCY, async (item): Promise<Verdict> => {
      const run = await runCase(
        {
          id: `number.${item.id}`,
          category: "read",
          prompt: item.prompt,
          expectTools: [],
          allowedWrite: null,
        },
        { model, provider, modelId },
      );
      const pool = toolNumbers(run.hlOutputs);
      const normalizedPool = new Set([...pool].map(normalize));
      const numbers = answerNumbers(run.text);
      const strictMisses = numbers.filter((value) => !pool.has(value));
      return {
        id: item.id,
        numbers: numbers.length,
        strictMisses,
        unmatchedAfterNormalize: strictMisses.filter(
          (value) => !normalizedPool.has(normalize(value)),
        ),
        hlCalls: run.hlOutputs.length,
        error: run.error,
        text: run.text,
      };
    });

    const lines = verdicts.map(
      (v) =>
        `${v.id.padEnd(10)} hl=${String(v.hlCalls)} numbers=${String(v.numbers)} strictMiss=[${v.strictMisses.join(" ")}] rewritten?=[${v.unmatchedAfterNormalize.join(" ")}]${v.error === null ? "" : ` error=${v.error}`}`,
    );
    const total = verdicts.reduce((sum, v) => sum + v.numbers, 0);
    const strict = verdicts.reduce((sum, v) => sum + v.strictMisses.length, 0);
    const rewritten = verdicts.reduce((sum, v) => sum + v.unmatchedAfterNormalize.length, 0);
    process.stdout.write(
      [
        `number-copy ${MODEL}: ${String(verdicts.length)} runs, ${String(total)} numbers, strict misses ${String(strict)}, after format ${String(rewritten)}`,
        ...lines,
        "",
        "--- answers with numbers that don't match even after format ---",
        ...verdicts
          .filter((v) => v.unmatchedAfterNormalize.length > 0)
          .map((v) => `[${v.id}] ${v.text.replaceAll("\n", " ⏎ ")}`),
        "",
      ].join("\n"),
    );
    expect(verdicts.every((v) => v.error === null)).toBe(true);
  }, 900_000);
});
