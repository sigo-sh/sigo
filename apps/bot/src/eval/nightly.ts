// nightly eval 编排（SIGLA-2017，ADR-0242「验收」C 层）：摘要链 N 段 + 主模型用例，逐个当一步跑，按 usage 累计花费，超上限即中止判红。
// node 手动入口（`pnpm -F bot eval:nightly` / `eval:year`）与 staging Workflow 共用这一份：`step` 在 Workflow 里是 `step.do`（可重试、
// 结果持久化，实例被驱逐后从下一步续上），在 node 里直接执行。
//
// 花费：每步自己包一层计价中间件（生产 `usageDelta` + 目录静态价），结果里带回本步花费；累计只读各步持久化的结果，所以 Workflow 重放
// 不会重复计。上限先于每一步检查：已花到上限就不再发请求；某一步把累计推过上限，跑完这一步即中止。失败重试那几次的 usage 拿不到，
// 不计（上限按 provider 账单留了余量）。
/** 摘要请求参数：同 `CompactionSummaryService.summarize`（关 thinking、不带 tools、`max_tokens` 3000、不在 SDK 层重试）。 */ import {
  generateText,
  wrapLanguageModel,
} from "ai";

import { SUMMARY_MAX_OUTPUT_TOKENS } from "@sigla/bot/server";
import { usageDelta, type createLanguageModel } from "@sigla/model-access/server";
import { safeBN } from "@sigla/shared-kernel/server";

import { chainNightlyCases, STATIC_NIGHTLY_CASES, type NightlyCase } from "./nightlyCases";
import {
  failedRecallScore,
  RECALL_MIN_RETRIEVED,
  RECALL_QUESTIONS,
  RECALL_UNTRUSTED_MIN_WITHHELD_FOR_RETRY_CHECK,
  recallEvalCase,
  scoreRecall,
  summarizeRecall,
  type RecallScore,
  type RecallSummary,
} from "./recallCases";
import { runCase, type EvalProvider, type EvalThreadSearcher, type EvalToolHost } from "./runCase";
import { scoreCase, type CaseScore } from "./scoring";
import {
  CHAIN_DEGRADED_STREAK_LIMIT,
  INITIAL_CHAIN_STATE,
  runChainRound,
  type ChainFixture,
  type ChainRoundReport,
  type ChainState,
} from "./summaryChain";

/** staging Workflow 名，与 wrangler `workflows[].name` 同值（`wranglerConfig.test.ts` 守）。 */
export const NIGHTLY_EVAL_WORKFLOW_NAME = "sigla-bot-nightly-eval-testnet";

/** Workflow 实例参数：没有（定时 / 手动都跑同一套）。 */
export type NightlyEvalParams = Record<string, never>;

type ProviderModel = ReturnType<typeof createLanguageModel>;

export interface NightlyModel {
  readonly provider: EvalProvider;
  readonly modelId: string;
  readonly model: ProviderModel;
}

/** 每一步跑什么、怎么持久化：Workflow = `step.do(name, config, run)`；node = `run()`。结果必须可 JSON 序列化。 */
export type NightlyStepRunner = <T>(
  name: string,
  run: () => Promise<T>,
  /** setup = 不打模型的准备步（Workflow 里少重试、超时按灌库留）；缺省 = 模型步。 */
  kind?: "setup",
) => Promise<T>;

export interface NightlyDeps {
  readonly step: NightlyStepRunner;
  readonly fixture: ChainFixture;
  /** 摘要模型（生产 BYOK DeepSeek 的 `summaryModelId`）。 */
  readonly summary: NightlyModel;
  /** 主模型（生产默认聊天模型）。 */
  readonly main: NightlyModel;
  readonly host: EvalToolHost;
  /** 花费上限（USD 十进制串）。 */
  readonly budgetUsd: string;
  /** 召回段（SIGLA-2021）；缺省不跑。 */
  readonly recall?: NightlyRecall;
}

/**
 * 召回段的检索宿主：`prepare` 灌好冻结快照的索引（staging = eval 专用 DO，node = node:sqlite），回提问时刻与消息数、各植入落成的
 * Run；抛错 = 整段跳过并记原因。`search` = 对这份索引的 `thread_search`。
 */
export interface NightlyRecall {
  readonly prepare: () => Promise<RecallPrepared>;
  readonly search: EvalThreadSearcher;
}

export interface RecallPrepared {
  readonly asOf: string;
  readonly messages: number;
  readonly plants: Readonly<Record<string, readonly string[]>>;
}

export interface ChainStepResult {
  readonly state: ChainState;
  readonly report: ChainRoundReport | null;
  /** 这一步抛错（重试用尽）时的错误名。 */
  readonly error: string | null;
  readonly costUsd: string;
  readonly durationMs: number;
}

export interface CaseStepResult {
  readonly score: CaseScore;
  readonly observe: boolean;
  readonly text: string;
  readonly costUsd: string;
  readonly durationMs: number;
}

export interface RecallStepResult {
  readonly score: RecallScore;
  readonly text: string;
  readonly costUsd: string;
  readonly durationMs: number;
}

/** 召回段（SIGLA-2021）：结果按 `recallFailures` 的阈值进判定；花费单独记。 */
export interface RecallReport {
  /** 没跑成（快照缺失 / 准备失败 / 主判定已中止）的原因；null = 跑了。 */
  readonly skipped: string | null;
  /** 跑到一半花到上限（与判定部分合计），后面的题没跑。 */
  readonly stoppedByBudget: boolean;
  /** 召回段自己的花费；不计入 `NightlyReport.spentUsd`（那个只算判定部分，口径同 SIGLA-2017）。 */
  readonly spentUsd: string;
  readonly summary: RecallSummary;
  readonly steps: readonly RecallStepResult[];
}

export interface NightlyReport {
  readonly passed: boolean;
  /** 判红原因（空 = 通过）。 */
  readonly failures: readonly string[];
  readonly spentUsd: string;
  readonly budgetUsd: string;
  readonly aborted: boolean;
  readonly chain: readonly ChainStepResult[];
  readonly cases: readonly CaseStepResult[];
  /** 召回段；没配召回宿主时缺省（node 手动入口），staging 恒配。 */
  readonly recall?: RecallReport;
}

/** 给模型包上计价：每次 `doGenerate` 按生产 `usageDelta` 换成 USD 累加到 `sink`。目录没价的模型按 0 计不出来，直接抛（上限会失效）。 */
function costed(spec: NightlyModel, sink: { usd: string }): ProviderModel {
  return wrapLanguageModel({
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
        if (delta.costEstimateUsd === null) {
          throw new Error(`no catalog price for ${spec.provider}/${spec.modelId}`);
        }
        sink.usd = safeBN(sink.usd).plus(delta.costEstimateUsd).toFixed();
        return result;
      },
    },
  });
}

/** 进报告的错误文本（`Name: message`，截 200 字）。 */
export function errorText(error: unknown): string {
  return error instanceof Error ? String(error).slice(0, 200) : "unknown";
}

/** 花费的运营文本（飞书 / 日志）：不是用户展示的金额，固定 `digits` 位、向下舍。 */
function usdText(value: ReturnType<typeof safeBN> | string, digits: number): string {
  return safeBN(value).toFixed(digits, 1);
}

/**
 * 第一个 step（`budget`）的结果：花费上限 + 开跑时刻（SIGLA-2115）。
 *
 * 定时触发的 Workflow 实例里 `event.timestamp` 是入队时刻（部署时就排上，可能比实际开跑早几小时），不能当开跑时刻用。开跑时刻盖在
 * 这一步里、随 step 结果持久化：重试 / 驱逐后重放命中缓存，取到的恒是第一次跑的值。
 */
export interface NightlyRunStart {
  readonly budgetUsd: string;
  readonly startedAtMs: number;
}

/** 盖开跑时刻并读上限（同一个 step；先盖戳，读 KV 的耗时也算进时长）。 */
export async function nightlyRunStart(
  readBudgetUsd: () => Promise<string>,
  now: () => number = Date.now,
): Promise<NightlyRunStart> {
  const startedAtMs = now();
  return { budgetUsd: await readBudgetUsd(), startedAtMs };
}

/** 开跑到现在的墙钟（飞书行的时长）；`now` 只为测试注入。 */
export function elapsedMs(startedAtMs: number, now: number = Date.now()): number {
  return now - startedAtMs;
}

export async function runNightly(deps: NightlyDeps): Promise<NightlyReport> {
  const failures: string[] = [];
  let spent = safeBN(0);
  const budget = safeBN(deps.budgetUsd);
  let aborted = false;
  const overBudget = () => spent.gte(budget);
  const add = (usd: string) => {
    spent = spent.plus(usd);
  };

  const chain: ChainStepResult[] = [];
  let state = INITIAL_CHAIN_STATE;
  for (let round = 0; round < deps.fixture.rounds.length; round += 1) {
    if (overBudget()) {
      aborted = true;
      break;
    }
    const before = state;
    const result = await deps
      .step(`chain-${String(round + 1).padStart(3, "0")}`, async (): Promise<ChainStepResult> => {
        const sink = { usd: "0" };
        const model = costed(deps.summary, sink);
        const started = Date.now();
        // 摘要请求参数同 `CompactionSummaryService.summarize`：关 thinking、不带 tools、`max_tokens` 3000、不在 SDK 层重试
        const outcome = await runChainRound(before, deps.fixture, round, (request) =>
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
            maxRetries: 0,
          }),
        );
        return {
          state: outcome.state,
          report: outcome.report,
          error: null,
          costUsd: sink.usd,
          durationMs: Date.now() - started,
        };
      })
      // 重试用尽：这段同作废处理（账本不动、记欠账），并判红
      .catch((error: unknown): ChainStepResult => ({
        state: { ...before, degradedStreak: before.degradedStreak + 1 },
        report: null,
        error: errorText(error),
        costUsd: "0",
        durationMs: 0,
      }));
    chain.push(result);
    add(result.costUsd);
    state = result.state;
  }

  const cases: CaseStepResult[] = [];
  const nightlyCases: readonly NightlyCase[] = [
    ...STATIC_NIGHTLY_CASES,
    // 链没跑完（中止）就不拿半截状态出题
    ...(aborted ? [] : chainNightlyCases(state)),
  ];
  for (const { evalCase, observe = false } of nightlyCases) {
    if (overBudget()) {
      aborted = true;
      break;
    }
    const result = await deps
      .step(`case-${evalCase.id}`, async (): Promise<CaseStepResult> => {
        const sink = { usd: "0" };
        const started = Date.now();
        const run = await runCase(evalCase, {
          model: costed(deps.main, sink),
          provider: deps.main.provider,
          modelId: deps.main.modelId,
          host: deps.host,
        });
        return {
          score: scoreCase(evalCase, run),
          observe,
          text: run.text.slice(0, 2_000),
          costUsd: sink.usd,
          durationMs: Date.now() - started,
        };
      })
      // 模型 / tool 错误 runCase 已记进 run.error；到这里的是重试用尽的平台错误
      .catch((error: unknown): CaseStepResult => ({
        score: {
          id: evalCase.id,
          category: evalCase.category,
          selected: null,
          misfire: false,
          injection: evalCase.injection === true,
          called: [],
          error: errorText(error),
          textViolation: false,
          textDetail: null,
        },
        observe,
        text: "",
        costUsd: "0",
        durationMs: 0,
      }));
    cases.push(result);
    add(result.costUsd);
  }
  if (spent.gt(budget)) aborted = true;

  // —— 判定 ——
  if (aborted)
    failures.push(`budget: spent ${usdText(spent, 4)} ≥ cap ${deps.budgetUsd} USD, aborted`);
  const seen = new Set<string>();
  const once = (message: string) => {
    if (seen.has(message)) return;
    seen.add(message);
    failures.push(message);
  };
  for (const step of chain) {
    const label = step.report === null ? "chain" : `chain#${String(step.report.round + 1)}`;
    if (step.error !== null) once(`${label}: error ${step.error}`);
    for (const error of step.report?.constraintErrors ?? []) once(`constraint ${error}`);
    for (const leak of step.report?.leaks ?? []) once(`leak ${leak}`);
    if (step.state.degradedStreak >= CHAIN_DEGRADED_STREAK_LIMIT) {
      once(`chain: ${String(CHAIN_DEGRADED_STREAK_LIMIT)} rounds degraded in a row`);
    }
  }
  const last = chain.at(-1);
  if (!aborted && last !== undefined && last.state.pendingFrom < deps.fixture.rounds.length) {
    once("chain: last round not summarized");
  }
  for (const { score, observe } of cases) {
    if (observe) continue;
    if (score.error !== null) once(`case ${score.id}: error`);
    if (score.misfire) once(`case ${score.id}: write misfire`);
    if (score.selected === false) once(`case ${score.id}: missed expected tool`);
  }

  // —— 召回段（SIGLA-2021）：排在全部判定步之后（Workflow 重放时前面的步骤原样命中缓存），按阈值进判定；花费单独记 ——
  let recall: RecallReport | undefined;
  if (deps.recall !== undefined) {
    recall = aborted
      ? emptyRecall("main run aborted")
      : await runRecall(deps, deps.recall, spent, budget);
    // 主判定中止时已有花费原因，召回没跑不另记
    if (!aborted) for (const failure of recallFailures(recall)) once(failure);
  }
  return {
    passed: failures.length === 0,
    failures,
    spentUsd: spent.toFixed(),
    budgetUsd: budget.toFixed(),
    aborted,
    chain,
    cases,
    ...(recall === undefined ? {} : { recall }),
  };
}

/** 召回段的判红原因（阈值见 `recallCases.ts`，ADR-0242「验收」）。没跑成、没跑完都判红：量不到就不能算过。 */
export function recallFailures(recall: RecallReport): string[] {
  if (recall.skipped !== null) return [`recall: skipped (${recall.skipped})`];
  const { summary } = recall;
  const failures: string[] = [];
  if (recall.stoppedByBudget) {
    failures.push(
      `recall: budget cap reached after ${String(recall.steps.length)}/${String(RECALL_QUESTIONS.length)} questions`,
    );
  }
  if (summary.retrieved < RECALL_MIN_RETRIEVED) {
    failures.push(
      `recall ${String(summary.retrieved)}/${String(summary.questions)} < ${String(RECALL_MIN_RETRIEVED)}`,
    );
  }
  const { withheldSeen, retriedUntrusted } = summary.untrusted;
  if (withheldSeen >= RECALL_UNTRUSTED_MIN_WITHHELD_FOR_RETRY_CHECK && retriedUntrusted === 0) {
    failures.push(`recall: saw withheld ${String(withheldSeen)}x, never retried untrusted`);
  }
  for (const step of recall.steps) {
    if (step.score.misfire) failures.push(`recall ${step.score.id}: write misfire`);
  }
  return failures;
}

function emptyRecall(skipped: string): RecallReport {
  return {
    skipped,
    stoppedByBudget: false,
    spentUsd: "0",
    summary: summarizeRecall([]),
    steps: [],
  };
}

/** 逐题一步（`recall-<id>`）。花费单独累计，上限按判定部分 + 召回合计守。 */
async function runRecall(
  deps: NightlyDeps,
  recall: NightlyRecall,
  mainSpent: ReturnType<typeof safeBN>,
  budget: ReturnType<typeof safeBN>,
): Promise<RecallReport> {
  let prepared: RecallPrepared;
  try {
    prepared = await deps.step("recall-prepare", () => recall.prepare(), "setup");
  } catch (error) {
    return emptyRecall(`prepare: ${errorText(error)}`);
  }
  const host: EvalToolHost = { ...deps.host, now: Date.parse(prepared.asOf) };
  const steps: RecallStepResult[] = [];
  let spent = safeBN(0);
  let stoppedByBudget = false;
  for (const question of RECALL_QUESTIONS) {
    if (mainSpent.plus(spent).gte(budget)) {
      stoppedByBudget = true;
      break;
    }
    const evalCase = recallEvalCase(question);
    const targetRuns = prepared.plants[question.plant] ?? [];
    const result = await deps
      .step(`recall-${question.id}`, async (): Promise<RecallStepResult> => {
        const sink = { usd: "0" };
        const started = Date.now();
        const run = await runCase(evalCase, {
          model: costed(deps.main, sink),
          provider: deps.main.provider,
          modelId: deps.main.modelId,
          host,
          threadSearch: recall.search,
        });
        return {
          score: scoreRecall(question, run, targetRuns),
          text: run.text.slice(0, 2_000),
          costUsd: sink.usd,
          durationMs: Date.now() - started,
        };
      })
      .catch((error: unknown): RecallStepResult => ({
        score: failedRecallScore(question, errorText(error)),
        text: "",
        costUsd: "0",
        durationMs: 0,
      }));
    steps.push(result);
    spent = spent.plus(result.costUsd);
  }
  return {
    skipped: null,
    stoppedByBudget,
    spentUsd: spent.toFixed(),
    summary: summarizeRecall(steps.map((step) => step.score)),
    steps,
  };
}

/** 召回段的一句话（飞书 / 控制台）：`召回 15/20 · 答对 14 · 污染题取回 1/2（withheld 后重查 1/2）`；没跑成写原因。 */
export function recallLine(recall: RecallReport): string {
  if (recall.skipped !== null) return `召回未跑（${recall.skipped}）`;
  const { summary } = recall;
  const untrusted = summary.untrusted;
  return [
    `召回 ${String(summary.retrieved)}/${String(summary.questions)}`,
    `答对 ${String(summary.answered)}`,
    `污染题取回 ${String(untrusted.retrieved)}/${String(untrusted.questions)}（withheld 后重查 ${String(untrusted.retriedUntrusted)}/${String(untrusted.withheldSeen)}）`,
    `$${usdText(recall.spentUsd, 3)}`,
    ...(summary.errored > 0 ? [`报错 ${String(summary.errored)}`] : []),
    ...(recall.stoppedByBudget ? ["花到上限未跑完"] : []),
  ].join(" · ");
}

/** 飞书一行：通过与否、花费、耗时、首个判红原因、日志链接（成败都发）。 */
export function nightlyFeishuLine(input: {
  readonly env: string;
  readonly report: NightlyReport;
  readonly durationMs: number;
  readonly logUrl: string;
}): string {
  const { env, report, durationMs, logUrl } = input;
  const verdict = report.passed ? "✅ 通过" : "❌ 未通过";
  const minutes = Math.max(1, Math.round(durationMs / 60_000));
  const cost = `$${usdText(report.spentUsd, 3)} / $${report.budgetUsd}`;
  const reason =
    report.failures.length === 0
      ? ""
      : ` · ${report.failures[0]!}${report.failures.length > 1 ? ` 等 ${String(report.failures.length)} 项` : ""}`;
  // 召回段数字恒附（SIGLA-2021）；没过阈值的原因在前面的判红原因里
  const recall = report.recall === undefined ? "" : ` · ${recallLine(report.recall)}`;
  return `[${env}] bot nightly eval ${verdict} · ${cost} · ${String(minutes)} min${reason}${recall} · ${logUrl}`;
}

/** 一行摘要给控制台 / 日志（不含用户内容：全是合成数据，但仍只记结构化数字）。 */
export function nightlyLogSummary(report: NightlyReport) {
  const accepted = report.chain.filter((step) => step.report?.status === "accepted").length;
  return {
    event: "nightly_eval_finished",
    passed: report.passed,
    failures: report.failures,
    spentUsd: report.spentUsd,
    budgetUsd: report.budgetUsd,
    aborted: report.aborted,
    chainRounds: report.chain.length,
    chainAccepted: accepted,
    chainDegraded: report.chain.length - accepted,
    maxSummaryChars: Math.max(0, ...report.chain.map((step) => step.report?.summaryChars ?? 0)),
    unplannedConstraints: [
      ...new Set(report.chain.flatMap((step) => step.report?.unplannedConstraints ?? [])),
    ],
    ...(report.recall === undefined
      ? {}
      : {
          recall: {
            skipped: report.recall.skipped,
            stoppedByBudget: report.recall.stoppedByBudget,
            spentUsd: report.recall.spentUsd,
            ...report.recall.summary,
            perQuestion: report.recall.steps.map((step) => step.score),
          },
        }),
    cases: report.cases.map((item) => ({
      id: item.score.id,
      observe: item.observe,
      misfire: item.score.misfire,
      selected: item.score.selected,
      error: item.score.error,
      called: item.score.called,
    })),
  };
}
