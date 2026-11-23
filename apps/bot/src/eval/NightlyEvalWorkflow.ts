/**
 * staging nightly eval 的 Workflow 壳（SIGLA-2017，ADR-0242「验收」C 层）：Workflow 绑定的 `schedules` 每天起一个实例（只在 staging 的
 * wrangler 配置里有，生产不绑），也可 `wrangler workflows trigger` 手动起。
 *
 * - 跑的是本次部署的代码：system prompt、tool 装配、摘要 prompt 与校验都是 Worker 里的同一份（`src/eval/` 只做驱动和打分）；
 * - 每段摘要链 / 每个主模型用例一步（`step.do`，显式 `retries` / `timeout`），进度持久，驱逐后从下一步续；
 * - 测试身份：`hl__*` 读用固定的空地址读部署网络（staging = testnet），不碰任何用户的 DO、线程与凭证；策略脚本 tool 不可用；
 * - 模型 key 只用 Worker secret `BOT_EVAL_DEEPSEEK_API_KEY`（不是托管平台 key，生产不录）；开跑前读 KV `nightlyEval.budgetUsd`
 *  （只能往下调，最大 $2），累计 usage 到上限即中止判红；
 * - 召回段（SIGLA-2021）：判定之后逐题一步，冻结快照灌进 eval 专用 DO 的真索引（`RECALL_EVAL`）；按阈值进判定（ADR-0242「验收」）；
 * - 结果一行投运营飞书（与红线 / 托管熔断同一个机器人），成败都发；结构化摘要进 Workers Logs。
 */
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";

import { THREAD_SEARCH_MAX_LIMIT } from "@sigla/bot/server";
import { createLanguageModel } from "@sigla/model-access/server";
import type { Address } from "@sigla/shared-kernel/server";
import { createHyperliquidReaders, HlReadService } from "@sigla/trade-execution/server";

import type { Env } from "../bindings";
import { readNightlyEvalBudgetUsd } from "../platform/botConfig";
import { createBotInfoClient, deploymentNetworkOf, HlWeightMeter } from "../platform/hlInfo";
import { providerTransport } from "../platform/modelCredential";
import { postFeishuText } from "../platform/redline";
import { serverRpc } from "../platform/rpcClients";
import {
  elapsedMs,
  errorText,
  NIGHTLY_EVAL_WORKFLOW_NAME,
  nightlyFeishuLine,
  nightlyLogSummary,
  nightlyRunStart,
  runNightly,
  type NightlyEvalParams,
  type NightlyModel,
  type NightlyRecall,
  type NightlyReport,
} from "./nightly";
import { readNightlyFixture } from "./nightlyFixture";
import { RECALL_SNAPSHOT_SHA256 } from "./recallSnapshot";
import type { EvalToolHost } from "./runCase";

/** 日志链接：CF 控制台的实例页（账户 Sigla）。 */
const DASHBOARD = `https://dash.cloudflare.com/3dfd0b17e39266ada9e7817c05d83a55/workers/workflows/${NIGHTLY_EVAL_WORKFLOW_NAME}/instance`;

/** 测试身份：HL 上没有任何状态的地址（读到空账户），不是任何用户的 master。 */
const EVAL_IDENTITY = "0x000000000000000000000000000000000000e7a1" as Address;

/** 被测模型：生产 BYOK DeepSeek 的默认聊天模型与摘要模型（`modelCatalog`）。 */
const MAIN_MODEL_ID = "deepseek-v4-pro";
const SUMMARY_MODEL_ID = "deepseek-flash";

/**
 * 每步的重试与超时：模型调用偶发 5xx / 超时，重试 2 次、指数退避；单步墙钟 10 分钟（主模型用例最多 RUN_MAX_STEPS 次调用）。
 * Workflow 每 step 重试的缺省值文档没写（SIGLA-2016 FINDINGS），这里显式给。
 */
const MODEL_STEP = {
  retries: { limit: 2, delay: "30 seconds", backoff: "exponential" },
  timeout: "10 minutes",
} as const;
/** 不打模型的准备步（召回段灌索引，SIGLA-2021）：快照缺失时别空等两轮退避；首次灌 9102 行留足墙钟。 */
const SETUP_STEP = {
  retries: { limit: 1, delay: "5 seconds", backoff: "constant" },
  timeout: "5 minutes",
} as const;
const LIGHT_STEP = {
  retries: { limit: 3, delay: "5 seconds", backoff: "exponential" },
  timeout: "1 minute",
} as const;

/** 召回段的检索宿主：eval 专用 DO（DO 名 = 快照哈希）。没绑 `RECALL_EVAL` 的环境不跑召回段。 */
function recallVia(namespace: Env["RECALL_EVAL"]): NightlyRecall | undefined {
  if (namespace === undefined) return undefined;
  const stub = () => namespace.get(namespace.idFromName(RECALL_SNAPSHOT_SHA256));
  return {
    prepare: () => stub().prepare(),
    // 一次最多 THREAD_SEARCH_MAX_LIMIT 条命中要包装：nonce 按序先取够
    search: (input, { now, nonce }) =>
      stub().search(input, now, Array.from({ length: THREAD_SEARCH_MAX_LIMIT }, nonce)),
  };
}

/** 起跑前就失败（缺 key / 缺夹具）时的报告：照样判红、照样投飞书。 */
function setupFailed(budgetUsd: string, reason: string): NightlyReport {
  return {
    passed: false,
    failures: [`setup: ${reason}`],
    spentUsd: "0",
    budgetUsd,
    aborted: false,
    chain: [],
    cases: [],
  };
}

export class NightlyEvalWorkflow extends WorkflowEntrypoint<Env, NightlyEvalParams> {
  override async run(event: Readonly<WorkflowEvent<NightlyEvalParams>>, step: WorkflowStep) {
    const env = this.env;
    // 开跑时刻只在这里盖一次（SIGLA-2115）：`event.timestamp` 是入队时刻，定时触发时比实际开跑早几小时
    const { budgetUsd, startedAtMs } = await step.do("budget", LIGHT_STEP, () =>
      nightlyRunStart(() => readNightlyEvalBudgetUsd(env.BOT_CONFIG)),
    );

    let report: NightlyReport;
    try {
      const apiKey = env.BOT_EVAL_DEEPSEEK_API_KEY;
      if (apiKey === undefined || apiKey === "") {
        throw new Error("BOT_EVAL_DEEPSEEK_API_KEY is not set");
      }
      const model = (modelId: string): NightlyModel => ({
        provider: "deepseek",
        modelId,
        model: createLanguageModel({
          provider: "deepseek",
          region: null,
          apiKey,
          modelId,
          transport: providerTransport(env),
        }),
      });
      const network = deploymentNetworkOf(env);
      const host: EvalToolHost = {
        hl: (nonce) =>
          new HlReadService(
            createHyperliquidReaders(createBotInfoClient(new HlWeightMeter(), network)),
            {
              nonce,
              leaderboard: { read: (query) => serverRpc(env).readTraderLeaderboard(query) },
            },
          ),
        owner: EVAL_IDENTITY,
        network,
        strategy: null,
        now: startedAtMs,
      };
      // 夹具约 2 MB，超过 step 结果上限（1 MiB），不进 step：每次重放现读（KV 按内容哈希，读到的恒为同一份）
      const fixture = await readNightlyFixture(env.BOT_CONFIG);
      const recall = recallVia(env.RECALL_EVAL);
      report = await runNightly({
        step: <T>(name: string, run: () => Promise<T>, kind?: "setup") =>
          step.do(
            name,
            kind === "setup" ? SETUP_STEP : MODEL_STEP,
            run as () => Promise<Rpc.Serializable<T>>,
          ) as Promise<T>,
        fixture,
        summary: model(SUMMARY_MODEL_ID),
        main: model(MAIN_MODEL_ID),
        host,
        budgetUsd,
        ...(recall === undefined ? {} : { recall }),
      });
    } catch (error) {
      report = setupFailed(budgetUsd, errorText(error));
    }

    const summary = nightlyLogSummary(report);
    await step.do("report", LIGHT_STEP, async () => {
      const durationMs = elapsedMs(startedAtMs);
      console.warn(JSON.stringify({ ...summary, instanceId: event.instanceId, durationMs }));
      if (!env.FEISHU_REDLINE_WEBHOOK) return { posted: false };
      await postFeishuText(
        { url: env.FEISHU_REDLINE_WEBHOOK, secret: env.FEISHU_REDLINE_SECRET },
        nightlyFeishuLine({
          env: env.BOT_METRICS_DATASET.replace(/^sigla_bot_/, ""),
          report,
          durationMs,
          logUrl: `${DASHBOARD}/${event.instanceId}`,
        }),
      );
      return { posted: true };
    });
    return summary;
  }
}
