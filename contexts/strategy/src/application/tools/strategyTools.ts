import { z } from "zod";

import {
  CONFIRMATION_CARD_GUIDANCE,
  DecimalText,
  STRATEGY_DEPLOYMENT_ACTIONS,
  STRATEGY_DEPLOYMENT_ERROR_CODES,
  STRATEGY_DEPLOYMENT_MODES,
  STRATEGY_INTERVALS,
  STRATEGY_STOP_POSITIONS,
  StrategyBacktestSampleSchema,
  type StrategyBacktestCard,
  type StrategyDeploymentCard,
  type StrategyDeploymentToolName,
  type StrategyToolName,
} from "@sigla/agent-tooling";

import { MAX_ACTIVE_DEPLOYMENTS } from "../../domain/deployment/lifecycle";
import { RunConfigSchema } from "../../domain/value-objects/runConfig";
import { MAX_SCRIPT_BYTES } from "../../domain/value-objects/scriptLimits";
import {
  CustomObservationRequestSchema,
  SaveCustomObservationRequestSchema,
} from "../observations/observationLibrary";
import { LookbackSchema, ScriptDeploymentRequestSchema } from "../requests";

// 策略脚本 tool 的契约（SIGLA-1876，ADR-0231 §2，spec §8；SIG-145 起归 strategy）：入参 zod、给模型的 description、回测卡 zod、结构化错误。
// 事实表在 `strategyToolPack.ts`；执行在 `application/tools/StrategyToolService.ts`，经 strategy Worker 的
// `StrategyRpc` 契约调用。运行配置与相对区间直接用 strategy 的 schema（单一来源），给模型的说明也在这里（ADR-0221 §2）。
// 选落点（ADR-0224 第 2 条、ADR-0231 §4）：运行时不调用模型的确定性规则落策略脚本，要临场判断的落 Routine——写进描述。

/** 不给区间时回测最近一年（spec 用户故事 11）。 */
export const DEFAULT_BACKTEST_LOOKBACK = { amount: 1, unit: "years" } as const;

const StrategyIdSchema = z
  .uuid()
  .describe("A strategy id from list_strategies or save_strategy_version.");
const VersionIdSchema = z.uuid();

export const GetStrategyGuideInputSchema = z.strictObject({});
export const ListStrategiesInputSchema = z.strictObject({});

export const GetStrategyInputSchema = z.strictObject({
  strategyId: StrategyIdSchema,
  versionId: VersionIdSchema.optional().describe(
    "A specific version to read. Defaults to the latest version.",
  ),
});

export const SaveStrategyVersionInputSchema = z
  .strictObject({
    strategyId: z
      .uuid()
      .optional()
      .describe("Add the new version to this existing strategy. Omit it to create a new strategy."),
    name: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .optional()
      .describe("Name of the new strategy (only when strategyId is omitted)."),
    description: z
      .string()
      .trim()
      .max(500)
      .optional()
      .describe("One-sentence description of the new strategy (only when strategyId is omitted)."),
    source: z
      .string()
      .min(1)
      .max(MAX_SCRIPT_BYTES)
      .describe(
        "The complete strategy script in the strategy script language (see get_strategy_guide).",
      )
      .optional(),
    definition: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(
        "Structured strategy JSON with schemaVersion, parameters, observations, and rules (entryExit, optional exitManagement). Follow get_strategy_guide.",
      ),
  })
  .refine(
    (input) => (input.strategyId === undefined) !== (input.name === undefined),
    "give strategyId to add a version, or name to create a new strategy (not both)",
  )
  .refine(
    (input) => input.strategyId === undefined || input.description === undefined,
    "description is only for a new strategy",
  )
  .refine(
    (input) => (input.source === undefined) !== (input.definition === undefined),
    "give exactly one of definition or source",
  );

export const RunBacktestInputSchema = z
  .strictObject({
    versionId: VersionIdSchema.describe(
      "The strategy version to backtest (from save_strategy_version or get_strategy).",
    ),
    config: RunConfigSchema.describe(
      "Run config: coin (a Hyperliquid main-DEX perp such as BTC), interval (1m, 5m, 15m, 1h, 4h or 1d), integer leverage, optional initialCapital in USDC (default 10000), params (input title → value; omitted ones use the script defaults) and costs (slippageBps, hlFeeRate).",
    ),
    lookback: LookbackSchema.optional().describe(
      'A range ending now, e.g. { amount: 3, unit: "months" }. Defaults to the last year when neither lookback nor from/to is given.',
    ),
    from: z.iso
      .datetime()
      .optional()
      .describe("Start of an absolute range (ISO 8601, UTC). Give with to."),
    to: z.iso
      .datetime()
      .optional()
      .describe("End of an absolute range (ISO 8601, UTC). Give with from."),
  })
  .refine(
    (input) => (input.from === undefined) === (input.to === undefined),
    "give from and to together",
  )
  .refine(
    (input) => input.lookback === undefined || input.from === undefined,
    "give either lookback or from/to, not both",
  );

// —— 观察点库（SIG-202）：内容字段直接用 strategy 的 schema（单一来源），给模型的说明归 bot ——

const ObservationIdSchema = z
  .uuid()
  .describe("A custom observation id from list_custom_observations or save_custom_observation.");

export const ListCustomObservationsInputSchema = z.strictObject({});

export const GetCustomObservationInputSchema = z.strictObject({
  observationId: ObservationIdSchema,
  revision: CustomObservationRequestSchema.shape.revision.describe(
    "A specific revision to read. Defaults to the latest revision.",
  ),
});

const observationContent = SaveCustomObservationRequestSchema.shape;
export const SaveCustomObservationInputSchema = z
  .strictObject({
    observationId: ObservationIdSchema.optional().describe(
      "Save a new revision of this observation. Omit it to create a new observation.",
    ),
    baseRevision: observationContent.baseRevision.describe(
      "With observationId: the revision you read and changed (from get_custom_observation). The save is rejected if a newer revision exists.",
    ),
    name: observationContent.name.describe(
      'Short plain-language name the user sees, e.g. "Volume surge".',
    ),
    description: observationContent.description.describe(
      "One or two plain-language sentences the user sees instead of the code: what it watches and when it is true or what number it gives.",
    ),
    output: observationContent.output.describe('"number" or "boolean" (true or false).'),
    inputs: observationContent.inputs.describe(
      'Values a strategy binds when it references this observation: { name (JavaScript identifier, read as inputs.<name>), label (plain language), kind: "number" | "boolean" }. Defaults to none.',
    ),
    code: observationContent.code.describe(
      "The body of function observe(inputs, memory) { ... } in the strategy script language; return a number or true/false (see get_strategy_guide).",
    ),
  })
  .refine(
    (input) => (input.observationId === undefined) === (input.baseRevision === undefined),
    "give baseRevision (the revision you read) together with observationId",
  );

export type GetCustomObservationInput = z.output<typeof GetCustomObservationInputSchema>;
export type SaveCustomObservationInput = z.output<typeof SaveCustomObservationInputSchema>;

// —— 模拟部署管理（SIGLA-1880）：意图 = 入参过 zod 规范化后的样子（运行配置补全默认值），批准后执行的就是它 ——

const DeploymentIdSchema = z
  .uuid()
  .describe("A paper deployment id from list_strategies or get_strategy.");

export const StartPaperDeploymentInputSchema = z.strictObject({
  versionId: VersionIdSchema.describe(
    "The strategy version to run (from save_strategy_version or get_strategy).",
  ),
  config: RunConfigSchema.describe(
    "Run config, same shape as run_backtest: coin (a Hyperliquid main-DEX perp such as BTC), interval (1m, 5m, 15m, 1h, 4h or 1d), integer leverage, initialCapital = the simulated USDC capital (default 10000), params (input title → value; omitted ones use the script defaults) and costs (slippageBps, hlFeeRate).",
  ),
  maxDrawdownPct: ScriptDeploymentRequestSchema.shape.maxDrawdownPct.describe(
    'Optional drawdown limit in percent, e.g. "20": the deployment stops itself when its equity falls that far below its peak.',
  ),
});

/** 暂停 / 停止共用：只认部署。 */
export const PaperDeploymentTargetInputSchema = z.strictObject({
  deploymentId: DeploymentIdSchema,
});

export const SwitchDeploymentVersionInputSchema = z.strictObject({
  deploymentId: DeploymentIdSchema,
  versionId: VersionIdSchema.describe(
    "The version to switch to: another version of the same strategy.",
  ),
});

// —— 实盘部署管理（SIGLA-2056，spec §11.7）：开、暂停、停止；恢复与换版本只在 App 里做 ——

const LiveDeploymentIdSchema = z
  .uuid()
  .describe("A live deployment id from list_strategies or get_strategy.");

export const StartLiveDeploymentInputSchema = z.strictObject({
  versionId: VersionIdSchema.describe(
    "The strategy version to trade live (backtested on the same coin and interval).",
  ),
  config: RunConfigSchema.describe(
    "Run config, same shape as run_backtest: coin (a Hyperliquid main-DEX perp such as BTC), interval (1m, 5m, 15m, 1h, 4h or 1d), integer leverage (isolated margin: higher leverage puts the liquidation price closer), initialCapital = the real USDC budget this deployment may use, params (input title → value; omitted ones use the script defaults) and costs.",
  ),
  maxDrawdownPct: ScriptDeploymentRequestSchema.shape.maxDrawdownPct.describe(
    'Drawdown cap in percent between 5 and 90, e.g. "20" (default 30): when the equity falls that far below its peak the deployment closes its position and stops.',
  ),
});

/** 暂停实盘部署：只认部署。 */
export const LiveDeploymentTargetInputSchema = z.strictObject({
  deploymentId: LiveDeploymentIdSchema,
});

export const StopLiveDeploymentInputSchema = z.strictObject({
  deploymentId: LiveDeploymentIdSchema,
  position: z
    .enum(STRATEGY_STOP_POSITIONS)
    .default("close")
    .describe(
      'What to do with the open position: "close" (default) closes it at market and cancels the deployment\'s orders; "keep" leaves the position and its exit orders on the exchange for the user to manage.',
    ),
});

export type StartPaperDeploymentInput = z.output<typeof StartPaperDeploymentInputSchema>;
export type StartLiveDeploymentInput = z.output<typeof StartLiveDeploymentInputSchema>;

export type GetStrategyInput = z.output<typeof GetStrategyInputSchema>;
export type SaveStrategyVersionInput = z.output<typeof SaveStrategyVersionInputSchema>;
export type RunBacktestInput = z.output<typeof RunBacktestInputSchema>;

const IsoTime = z.iso.datetime();

/** 回测卡的出口校验（形状漂移在出口失败，不进线程）。 */
export const StrategyBacktestCardSchema = z.strictObject({
  kind: z.literal("strategy.backtest"),
  backtestId: z.uuid(),
  strategyId: z.uuid(),
  strategyName: z.string().min(1),
  versionNumber: z.int().min(1),
  coin: z.string().min(1),
  interval: z.enum(STRATEGY_INTERVALS),
  leverage: z.int().min(1),
  from: IsoTime,
  to: IsoTime,
  truncated: z.boolean(),
  status: z.enum(["completed", "failed"]),
  totalReturnPct: DecimalText.nullable(),
  maxDrawdownPct: DecimalText.nullable(),
  winRatePct: DecimalText.nullable(),
  tradeCount: z.int().min(0).nullable(),
  buyAndHoldReturnPct: DecimalText.nullable(),
  liquidations: z.int().min(0).nullable(),
  sampleComparison: StrategyBacktestSampleSchema,
  equity: z.array(DecimalText).max(60),
  error: z
    .strictObject({
      code: z.string().min(1),
      line: z.int().min(1).nullable(),
      column: z.int().min(1).nullable(),
    })
    .nullable(),
}) satisfies z.ZodType<StrategyBacktestCard>;

/** 部署确认卡的出口校验（建审批前；形状漂移在这里失败，不进线程）。 */
export const StrategyDeploymentCardSchema = z.strictObject({
  kind: z.literal("strategy.deployment"),
  action: z.enum(STRATEGY_DEPLOYMENT_ACTIONS),
  mode: z.enum(STRATEGY_DEPLOYMENT_MODES),
  position: z.enum(STRATEGY_STOP_POSITIONS).nullable(),
  confirmOnPhone: z.boolean(),
  strategyId: z.uuid(),
  strategyName: z.string().min(1),
  versionNumber: z.int().min(1),
  targetVersionNumber: z.int().min(1).nullable(),
  coin: z.string().min(1),
  interval: z.enum(STRATEGY_INTERVALS),
  leverage: z.int().min(1),
  capital: DecimalText,
  maxDrawdownPct: DecimalText.nullable(),
  deploymentId: z.uuid().nullable(),
  status: z.enum(["running", "paused"]).nullable(),
  equity: DecimalText.nullable(),
  smallBacktest: z.strictObject({ days: z.int().min(0), tradeCount: z.int().min(0) }).nullable(),
}) satisfies z.ZodType<StrategyDeploymentCard>;

const NO_CONFIRMATION =
  "It only creates something new and never changes anything that is running, so it needs no confirmation.";

const NEEDS_CONFIRMATION = `It needs the user's confirmation: calling it shows them a confirmation card and returns awaiting_approval, and nothing changes until they confirm, so never say it is done. ${CONFIRMATION_CARD_GUIDANCE}`;

export const STRATEGY_DEPLOYMENT_TOOL_CONTRACTS: Readonly<
  Record<StrategyDeploymentToolName, { readonly description: string; readonly input: z.ZodType }>
> = {
  start_paper_deployment: {
    description: `Start a saved strategy version as a paper deployment: it runs on live Hyperliquid candles with simulated USDC (config.initialCapital, default 10000), opens and closes simulated positions by itself and keeps running when the app is closed. Backtest the version first. A user can have at most ${String(MAX_ACTIVE_DEPLOYMENTS)} active paper deployments. ${NEEDS_CONFIRMATION}`,
    input: StartPaperDeploymentInputSchema,
  },
  pause_paper_deployment: {
    description: `Pause a running paper deployment: the script stops being evaluated and no new positions open, but the open position and its exit orders stay (pausing does not close anything). Only the user can resume it, from the deployment page. ${NEEDS_CONFIRMATION}`,
    input: PaperDeploymentTargetInputSchema,
  },
  stop_paper_deployment: {
    description: `Stop a paper deployment for good (running or paused): it closes the position at the latest price, cancels its orders and archives the results. A stopped deployment can't be restarted; start a new one instead. ${NEEDS_CONFIRMATION}`,
    input: PaperDeploymentTargetInputSchema,
  },
  switch_deployment_version: {
    description: `Switch a paper deployment to another version of the same strategy (e.g. a new version you saved after a better backtest). It keeps the simulated account and the open position; the script's state is reset and orders placed by the old version are cancelled. ${NEEDS_CONFIRMATION}`,
    input: SwitchDeploymentVersionInputSchema,
  },
  start_live_deployment: {
    description: `Start a saved strategy version trading for real on the user's Hyperliquid account (isolated margin, at most config.initialCapital USDC). Orders go through the user's bot trading delegation and risk limits. It needs a completed backtest of the version on the same coin and interval, a drawdown cap, and no other live deployment on that coin; if something is missing you get every reason. Only the user can confirm it, and only on their phone. Resuming or switching the version of a live deployment is done in the app, not here. ${NEEDS_CONFIRMATION}`,
    input: StartLiveDeploymentInputSchema,
  },
  pause_live_deployment: {
    description: `Pause a running live deployment: no new orders, its unfilled entry orders are cancelled, and the open position keeps its stop-loss / take-profit orders on the exchange. Only the user can resume it, on their phone. ${NEEDS_CONFIRMATION}`,
    input: LiveDeploymentTargetInputSchema,
  },
  stop_live_deployment: {
    description: `Stop a live deployment for good (running or paused). position "close" (default) closes the position at market and cancels its orders; "keep" hands the position and its exit orders over to the user. If the close does not fully fill, it is not stopped and keeps protecting the position. ${NEEDS_CONFIRMATION}`,
    input: StopLiveDeploymentInputSchema,
  },
};

export const STRATEGY_TOOL_CONTRACTS: Readonly<
  Record<StrategyToolName, { readonly description: string; readonly input: z.ZodType }>
> = {
  get_strategy_guide: {
    description:
      "Load the guide to structured strategy definitions and the strategy script language, with validation rules and examples for both. Call it before writing or editing a strategy.",
    input: GetStrategyGuideInputSchema,
  },
  list_strategies: {
    description:
      "List the user's strategy scripts (they belong to the user and are shared by all their bots): name, number of versions, latest version, and active paper and live deployments with their status. A strategy script is a deterministic trading rule the platform backtests and runs without calling a model; for tasks that need your judgment each time, propose a routine instead.",
    input: ListStrategiesInputSchema,
  },
  get_strategy: {
    description:
      "Read one strategy's versions, the selected version's structured definition or code source, saved run configs, recent backtests, and active paper and live deployments. Defaults to the latest version. Read it before changing an existing strategy.",
    input: GetStrategyInputSchema,
  },
  save_strategy_version: {
    description: `Save a new immutable strategy version. Give strategyId to add a version or name to create a strategy. Prefer definition for deterministic observations and rules, or give source to save a code strategy. Fix all validation issues before saving again. Load get_strategy_guide first. For tasks that need your judgment each time, propose a routine. ${NO_CONFIRMATION}`,
    input: SaveStrategyVersionInputSchema,
  },
  list_custom_observations: {
    description:
      "List the user's observation library: custom observations (deterministic calculations written from the user's own trading ideas) that any of their structured strategies can reference. Each has a plain-language description, latest revision, output, inputs, the market data its code reads, and usedBy: the strategies whose latest version, or a running or paused deployment's version, references it (behind: true when that version pins an older revision). Reuse a fitting one before writing a new one.",
    input: ListCustomObservationsInputSchema,
  },
  get_custom_observation: {
    description:
      "Read one custom observation from the user's library, including its code and which strategies use it. Defaults to the latest revision. Read it before changing the observation.",
    input: GetCustomObservationInputSchema,
  },
  save_custom_observation: {
    description: `Save a custom observation to the user's observation library: deterministic code that returns a number or true/false, for an idea no built-in observation covers. Give observationId and baseRevision (the revision you read) to save a new revision of an existing one, or omit both to create one. The code is validated like a strategy script; fix every issue (line and column are relative to the code) and save again. Saving never changes saved strategy versions or running deployments: reference the new revision in a new strategy version to use it. Load get_strategy_guide first. ${NO_CONFIRMATION}`,
    input: SaveCustomObservationInputSchema,
  },
  run_backtest: {
    description: `Backtest a saved strategy version on Hyperliquid mainnet history (candles and hourly funding, Hyperliquid and Sigla builder fees, liquidations). Give the version, a run config and a range (defaults to the last year). Returns the report summary and shows the user a backtest card. Running the same backtest again returns the earlier result. If the script fails on some bar, the result says where: fix it, save a new version and run again. New backtests are limited per day. ${NO_CONFIRMATION}`,
    input: RunBacktestInputSchema,
  },
};

/** strategy tool 的结构化失败（作为结果回给模型，不抛）。 */
export const STRATEGY_TOOL_ERROR_CODES = [
  "invalid_input",
  "invalid_script",
  "invalid_definition",
  "invalid_observation",
  "observation_not_found",
  "observation_revision_conflict",
  "strategy_not_found",
  "version_not_found",
  "unknown_market",
  "backtest_quota_exceeded",
  "strategy_unavailable",
  // 污染 Run 里提开实盘（ADR-0292 §7，SIGLA-2380 review 第 5 条）：不出卡
  "tainted_context",
  // 部署管理（模拟 SIGLA-1880、实盘 SIGLA-2056）：卡上要展示，住零依赖的 strategyCards.ts
  ...STRATEGY_DEPLOYMENT_ERROR_CODES,
] as const;
export type StrategyToolErrorCode = (typeof STRATEGY_TOOL_ERROR_CODES)[number];

const ERROR_MESSAGES: Readonly<Record<StrategyToolErrorCode, string>> = {
  invalid_input: "The request does not match the tool's input.",
  invalid_script:
    "The script did not pass validation, so no version was saved. Fix every issue listed (line and column are 1-based) and save again.",
  invalid_definition:
    "The strategy definition did not pass validation. Fix every issue at its JSON path and save again. Rule IDs identify rules even if their order changes.",
  invalid_observation:
    "The custom observation's code did not pass validation, so nothing was saved. Fix every issue listed (line and column are 1-based within the code) and save again.",
  observation_not_found:
    "No such custom observation (or revision) in this user's library. Use list_custom_observations to find it.",
  observation_revision_conflict:
    "Nothing was saved: this custom observation has a newer revision than the one you changed (another conversation may have edited it). Read it again with get_custom_observation, apply your change to that code, and save with baseRevision set to the revision you read.",
  strategy_not_found:
    "No such strategy for this user. Use list_strategies to find it, or create a new one with a name.",
  version_not_found:
    "No such strategy version for this user. Use get_strategy to find the version id.",
  unknown_market:
    "The run config's coin is not a Hyperliquid main-DEX perp with archived data. Use a perp name such as BTC or ETH.",
  backtest_quota_exceeded:
    "Today's backtest quota is used up. Do not run more backtests in this reply; tell the user when it resets.",
  strategy_unavailable:
    "The strategy service is temporarily unavailable. Tell the user you couldn't reach it and try again later.",
  tainted_context:
    "Not proposed: this conversation has read content from outside sources, so it cannot propose starting live trading. Tell the user to ask again in a new conversation that has not read outside content.",
  deployment_not_found:
    "No such deployment of that kind (paper or live) for this user. Use list_strategies or get_strategy to find its id.",
  deployment_stopped:
    "That deployment is already stopped and can't be changed. Start a new one instead.",
  deployment_already_paused:
    "That deployment is already paused. Only the user can resume it, from the deployment page.",
  version_already_deployed: "That paper deployment already runs this version.",
  leverage_exceeds_market:
    "The leverage is above this market's maximum on Hyperliquid. Use a lower leverage.",
  deployment_quota_exceeded: `The user already has the maximum of ${String(MAX_ACTIVE_DEPLOYMENTS)} active (running or paused) paper deployments. Ask them to stop one first.`,
  no_market_data:
    "Recent market data for this coin and interval is unavailable, so nothing changed. Try again later.",
  no_price:
    "There is no recent price for this market (data collection is behind), so it was not stopped. Try again later.",
  script_failed:
    "The script failed while warming up on recent candles, so nothing changed. Fix it (see the line and column), save a new version and try again.",
  live_start_blocked:
    "The live deployment can't start yet, so nothing changed. Tell the user every reason listed and what to do about each.",
  close_failed:
    "The market close did not fully fill, so the live deployment was not stopped; it keeps running and its exit orders stay on the exchange. The user can retry or stop it keeping the position.",
  cancel_failed:
    "Its unfilled entry orders could not be cancelled, so the live deployment was not stopped. Try again later.",
};

export interface StrategyToolError {
  readonly error: StrategyToolErrorCode;
  readonly message: string;
}

export function strategyToolError(code: StrategyToolErrorCode, detail?: string): StrategyToolError {
  return {
    error: code,
    message: detail === undefined ? ERROR_MESSAGES[code] : `${ERROR_MESSAGES[code]} ${detail}`,
  };
}
