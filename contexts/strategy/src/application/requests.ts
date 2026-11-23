import BigNumber from "bignumber.js";
import { z } from "zod";

import { DEPLOYMENT_EVENT_KINDS } from "../domain/entities/deployment";
import type { LiveWriteRequest } from "../domain/live/write";
import { LOOKBACK_UNITS, MAX_LOOKBACK } from "../domain/value-objects/lookback";
import { decimalString, RunConfigSchema } from "../domain/value-objects/runConfig";
import { MAX_SCRIPT_BYTES } from "../domain/value-objects/scriptLimits";
import type { LiveReadinessReport } from "./deployment/live/liveTrading";

// strategy Worker HTTP 请求体（apps/strategy 路由校验用；Bot 的 strategy Tool 包将来复用同一份，ADR-0231）。

const MAX_BACKTEST_SPAN_MS = 10 * 366 * 24 * 60 * 60 * 1000;
const MAX_SPAN_MESSAGE = "the range must be at most 10 years";

export const CreateScriptRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).default(""),
});

export const RenameScriptRequestSchema = CreateScriptRequestSchema.pick({ name: true });

/**
 * 保存新版本可给官方模板 id、脚本源码或结构化定义。源码的 64 KB 上限按 UTF-8 字节在静态校验里判；
 * 这里先按字符数挡掉明显超长的请求体。
 */
export const SaveVersionRequestSchema = z.union(
  [
    z.strictObject({ templateId: z.string().min(1).max(64) }),
    z.strictObject({ source: z.string().min(1).max(MAX_SCRIPT_BYTES) }),
    z.strictObject({ definition: z.unknown().nonoptional() }),
  ],
  { error: "give exactly one of templateId, source, or definition" },
);

const SourceSchema = z.string().min(1).max(MAX_SCRIPT_BYTES);

/** Bot 与对话的 id（Bot 那边的不透明串，只用于展示与筛选）。 */
export const BotIdSchema = z.string().min(1).max(64);

/**
 * 编写入口的调用来自哪个 Bot 的哪个对话（SIGLA-2187）：带了就记进版本 / 部署的出处，不带记「出处不明」。只做加法，旧调用方
 * 不带也照常工作。不在某段对话里发起的只带 `botId`，对话记 null（SIGLA-2188）。
 */
export const BotContextSchema = z.strictObject({
  botId: BotIdSchema,
  threadId: BotIdSchema.optional(),
});

/**
 * 编写入口存版本（SIGLA-1876，ADR-0231）：给策略 id = 追加新版本；给名字 = 新建策略连带 v1（校验通过才建策略）。
 * 官方模板走策略页，不经 AI（spec §8）。
 */
const NewStrategy = {
  name: CreateScriptRequestSchema.shape.name,
  description: CreateScriptRequestSchema.shape.description,
};
const SaveBot = { bot: BotContextSchema.optional() };

export const SaveScriptVersionRequestSchema = z.union(
  [
    z.strictObject({ scriptId: z.uuid(), source: SourceSchema, ...SaveBot }),
    z.strictObject({ ...NewStrategy, source: SourceSchema, ...SaveBot }),
    z.strictObject({ scriptId: z.uuid(), definition: z.unknown().nonoptional(), ...SaveBot }),
    z.strictObject({ ...NewStrategy, definition: z.unknown().nonoptional(), ...SaveBot }),
  ],
  { error: "give either scriptId to add a version, or name to create a new strategy" },
);

export const RunConfigRequestSchema = RunConfigSchema;

const versionAndRunConfig = { versionId: z.uuid(), runConfigId: z.uuid() };

/** 「最近 N 天 / 周 / 月 / 年」：服务端在发起时按 UTC 日历换算成具体时刻（spec §4）。 */
export const LookbackSchema = z
  .strictObject({ amount: z.number().int().min(1), unit: z.enum(LOOKBACK_UNITS) })
  .refine((lookback) => lookback.amount <= MAX_LOOKBACK[lookback.unit], MAX_SPAN_MESSAGE);

/** 回测区间二选一：具体的 `[from, to)`（ms），或相对区间 `lookback`。超出可用数据的部分截到归档里有数据的区间。 */
const absoluteRange = { from: z.number().int().min(0), to: z.number().int().min(0) };
const RANGE_CHOICE = { error: "give either from and to, or lookback" };

interface AbsoluteRange {
  readonly from: number;
  readonly to: number;
}
const toAfterFrom = (range: AbsoluteRange) => range.to > range.from;
const withinMaxSpan = (range: AbsoluteRange) => range.to - range.from <= MAX_BACKTEST_SPAN_MS;

export const RunBacktestRequestSchema = z.union(
  [
    z
      .strictObject({ ...versionAndRunConfig, ...absoluteRange })
      .refine(toAfterFrom, "to must be after from")
      .refine(withinMaxSpan, MAX_SPAN_MESSAGE),
    z.strictObject({ ...versionAndRunConfig, lookback: LookbackSchema }),
  ],
  RANGE_CHOICE,
);

/**
 * 编写入口跑回测（SIGLA-1876）：运行配置直接给内容，同一个脚本下按内容找现成的、没有才新建（不让 AI 每跑一次就多一份配置）。
 */
const versionAndConfig = { versionId: z.uuid(), config: RunConfigSchema };
export const ScriptBacktestRequestSchema = z.union(
  [
    z
      .strictObject({ ...versionAndConfig, ...absoluteRange })
      .refine(toAfterFrom, "to must be after from")
      .refine(withinMaxSpan, MAX_SPAN_MESSAGE),
    z.strictObject({ ...versionAndConfig, lookback: LookbackSchema }),
  ],
  RANGE_CHOICE,
);

/**
 * HTTP `POST /backtests` 收两种形状（SIGLA-1881 / SIGLA-1883）：运行配置给 id（`RunBacktestRequestSchema`），或直接给内容
 *（`ScriptBacktestRequestSchema`，同一个脚本下按内容复用，不让每跑一次就多一份配置——两壳的回测表单用这一种）。
 */
export const AnyBacktestRequestSchema = z.union(
  [RunBacktestRequestSchema, ScriptBacktestRequestSchema],
  {
    error: "give versionId with either runConfigId or config, and either from and to, or lookback",
  },
);

/** 回撤上限（百分比，十进制字符串，(0, 100]）：收盘权益比启动以来最高权益回撤到它就自动停止（SIGLA-1879）。 */
const MaxDrawdownPctSchema = decimalString("maxDrawdownPct must be a decimal string").refine(
  (value) => {
    const pct = new BigNumber(value);
    return pct.gt(0) && pct.lte(100);
  },
  "maxDrawdownPct must be in (0, 100]",
);

/**
 * 启动模拟部署（spec §5，SIGLA-1877）：版本 + 运行配置 + 模拟资金（USDC，规则同运行配置的初始资金；不给 = 10,000）。
 * 启动时拍下运行配置，之后改运行配置不影响这个部署。
 */
export const StartDeploymentRequestSchema = z.strictObject({
  ...versionAndRunConfig,
  capital: RunConfigSchema.shape.initialCapital.unwrap().optional(),
  maxDrawdownPct: MaxDrawdownPctSchema.optional(),
});

/** 实盘沿用创建即启动；也可照一个模拟部署的快照另建。 */
export const StartLiveDeploymentRequestSchema = z
  .strictObject({
    mode: z.literal("live"),
    versionId: z.uuid().optional(),
    runConfigId: z.uuid().optional(),
    fromDeploymentId: z.uuid().optional(),
    capital: RunConfigSchema.shape.initialCapital.unwrap().optional(),
    maxDrawdownPct: decimalString("maxDrawdownPct must be a decimal string").nullable().optional(),
  })
  .refine(
    (request) =>
      request.fromDeploymentId === undefined
        ? request.versionId !== undefined && request.runConfigId !== undefined
        : request.versionId === undefined && request.runConfigId === undefined,
    "provide versionId + runConfigId, or fromDeploymentId",
  );

/**
 * 启动请求。`grantId` 不在 HTTP schema 里（App 直开的授权由 strategy 自己向交易执行环境要，客户端不能自带）：Bot 确认卡批准后经 RPC
 * 带来手机上批的那份授权（SIG-90）。
 */
export type StartLiveDeploymentRequest = z.output<typeof StartLiveDeploymentRequestSchema> & {
  readonly grantId?: string | undefined;
};

/** 开实盘检查（SIGLA-2053）的来源：照抄一个模拟部署，或版本 + 运行配置，二选一。 */
export const LiveStartChecksQuerySchema = z.union([
  z.strictObject({ fromDeploymentId: z.uuid() }),
  z.strictObject({ versionId: z.uuid(), runConfigId: z.uuid() }),
]);
export type LiveStartChecksQuery = z.output<typeof LiveStartChecksQuerySchema>;
export const CreateDeploymentRequestSchema = z.union([
  StartDeploymentRequestSchema.extend({ mode: z.literal("paper").optional() }),
  StartLiveDeploymentRequestSchema,
]);

/**
 * 编写入口启动模拟部署（SIGLA-1880）：运行配置给内容（同 `ScriptBacktestRequestSchema`，按内容复用），模拟资金就是配置里的
 * 初始资金（不给 = 10,000 USDC）。
 */
export const ScriptDeploymentRequestSchema = z.strictObject({
  ...versionAndConfig,
  maxDrawdownPct: MaxDrawdownPctSchema.optional(),
  bot: BotContextSchema.optional(),
});

/** 换版本：同一个脚本的另一个版本（SIGLA-1879）。 */
export const SwitchDeploymentVersionRequestSchema = z.strictObject({ versionId: z.uuid() });

/** 静音 / 取消静音开平仓与出错的推送（SIGLA-1879）。 */
export const MuteDeploymentRequestSchema = z.strictObject({ muted: z.boolean() });

/**
 * 停止（SIGLA-2047，spec §11.6）：实盘二选一——`close` 市价平仓并撤掉本部署全部挂单（缺省），`keep` 保留持仓交给所有者、
 * 离场单留在交易所。模拟只能平仓。
 */
export const StopDeploymentRequestSchema = z.strictObject({
  position: z.enum(["close", "keep"]).default("close"),
});

/**
 * 恢复（SIGLA-2048，spec §11.5）：实盘有没清掉的仓位偏差时，`drift: "actual"` = 按交易所上的实际仓位继续（另一个选择是停止，
 * 走停止接口）。没有偏差时忽略。
 */
export const ResumeDeploymentRequestSchema = z.strictObject({
  drift: z.literal("actual").optional(),
});

// —— 实盘写（SIGLA-2041）：strategy 经 service binding 交给 Bot 写管线的请求。两边各自发版，Bot 的 RPC 入口先按它校验。——
const CoinSchema = z.string().min(1).max(32);
const PxSchema = decimalString("prices must be decimal strings");
const LiveWriteActionSchema = z.discriminatedUnion("kind", [
  z
    .strictObject({
      kind: z.literal("order"),
      coin: CoinSchema,
      side: z.enum(["buy", "sell"]),
      size: decimalString("size must be a decimal string"),
      type: z.enum(["ioc", "gtc"]),
      limitPx: PxSchema.nullable(),
      triggerPx: PxSchema.refine(
        (value) => new BigNumber(value).gt(0),
        "trigger price must be positive",
      ).optional(),
      triggerKind: z.literal("tp").optional(),
      reversalSize: PxSchema.refine((value) => new BigNumber(value).gt(0)).optional(),
      reduceOnly: z.boolean(),
    })
    .refine(
      (order) =>
        order.triggerKind !== "tp" ||
        (order.triggerPx !== undefined &&
          order.reduceOnly &&
          order.type === "ioc" &&
          order.limitPx === null &&
          order.reversalSize === undefined),
      "take profit needs a sized reduce-only market trigger",
    )
    .transform(({ triggerPx, triggerKind, reversalSize, ...order }) => ({
      ...order,
      ...(triggerPx === undefined ? {} : { triggerPx }),
      ...(triggerKind === undefined ? {} : { triggerKind }),
      ...(reversalSize === undefined ? {} : { reversalSize }),
    })),
  z.strictObject({
    kind: z.literal("position_tpsl"),
    coin: CoinSchema,
    tpTriggerPx: PxSchema.nullable(),
    slTriggerPx: PxSchema.nullable(),
  }),
  z.strictObject({
    kind: z.literal("trailing_stop"),
    coin: CoinSchema,
    retracementPx: PxSchema,
    activationPx: PxSchema.nullable(),
  }),
  z.strictObject({
    kind: z.literal("cancel"),
    coin: CoinSchema,
    oids: z.array(z.number().int().nonnegative()).min(1).max(100),
  }),
  z.strictObject({
    kind: z.literal("set_leverage"),
    coin: CoinSchema,
    leverage: z.number().int().min(1).max(100),
    isolated: z.literal(true),
  }),
]);

export const LiveWriteRequestSchema: z.ZodType<LiveWriteRequest> = z.strictObject({
  deploymentId: z.uuid(),
  key: z
    .strictObject({
      barOpenTime: z.number().int().nonnegative(),
      seq: z.number().int().nonnegative(),
      source: z.enum(["sync", "lifecycle", "breakout_sync", "breakout_replace"]).optional(),
    })
    // 缺省命名空间不留 `source: undefined`（契约类型是可缺省字段，不是可为 undefined）
    .transform(({ source, ...key }) => (source === undefined ? key : { ...key, source })),
  override: z.strictObject({
    coin: CoinSchema,
    leverage: z.number().int().min(1).max(100),
    maxOrderNotionalUsd: decimalString("maxOrderNotionalUsd must be a decimal string"),
  }),
  grantId: z.uuid().optional(),
  action: LiveWriteActionSchema,
});

/** strategy 调 `readiness` 时顺带报的（SIGLA-2152）：Bot 的 RPC 入口按它校验，对不上就当没报。 */
export const LiveReadinessReportSchema: z.ZodType<LiveReadinessReport> = z.strictObject({
  liveDeployments: z.number().int().min(0).max(10_000),
});

// —— 列表查询（SIGLA-1976）：游标分页，新的在前；`before` 是上一页返回的 `nextBefore`，对调用方不透明。查询串的值都是字符串，
// `limit` 要转数字。仓储多取一条（`limit + 1`）判断后面还有没有，不另做 COUNT。——

export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 100;

export interface CursorPage<T> {
  readonly items: readonly T[];
  /** 下一页（更早的）的游标；没有更早的 → null。 */
  readonly nextBefore: string | null;
}

/** 仓储按 `limit + 1` 取出的行 → 一页；多出来的那条只用来判断还有没有下一页。 */
export function takePage<T>(
  rows: readonly T[],
  limit: number,
  cursorOf: (last: T) => string,
): CursorPage<T> {
  if (rows.length <= limit) return { items: rows, nextBefore: null };
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return { items, nextBefore: last === undefined ? null : cursorOf(last) };
}

const pageLimit = {
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(DEFAULT_PAGE_LIMIT),
};

/** 一个策略的回测历史：可只看某个版本。游标 = 回测 id。 */
export const BacktestListQuerySchema = z.strictObject({
  ...pageLimit,
  before: z.uuid().optional(),
  versionId: z.uuid().optional(),
});

/** 策略列表（SIGLA-2187）：可只看归属某个 Bot 的。 */
export const StrategyListQuerySchema = z.strictObject({ botId: BotIdSchema.optional() });

/** 部署列表：active = 运行中 + 暂停中。游标 = 部署 id。 */
export const DeploymentListQuerySchema = z.strictObject({
  ...pageLimit,
  before: z.uuid().optional(),
  status: z.enum(["active", "stopped"]).optional(),
});

/** 部署事件：可按种类筛（`?kind=fill&kind=trade` = 成交记录）。游标 = 事件编号。 */
export const DeploymentEventsQuerySchema = z.strictObject({
  ...pageLimit,
  before: z
    .string()
    .regex(/^[1-9][0-9]{0,14}$/, "before must be a cursor returned as nextBefore")
    .transform(Number)
    .optional(),
  kind: z.array(z.enum(DEPLOYMENT_EVENT_KINDS)).min(1).optional(),
});

export type CreateScriptRequest = z.output<typeof CreateScriptRequestSchema>;
export type SaveVersionRequest = z.output<typeof SaveVersionRequestSchema>;
export type SaveScriptVersionRequest = z.output<typeof SaveScriptVersionRequestSchema>;
export type RunBacktestRequest = z.output<typeof RunBacktestRequestSchema>;
export type ScriptBacktestRequest = z.output<typeof ScriptBacktestRequestSchema>;
export type AnyBacktestRequest = z.output<typeof AnyBacktestRequestSchema>;
export type StartDeploymentRequest = z.output<typeof StartDeploymentRequestSchema>;
export type ScriptDeploymentRequest = z.output<typeof ScriptDeploymentRequestSchema>;
export type SwitchDeploymentVersionRequest = z.output<typeof SwitchDeploymentVersionRequestSchema>;
export type MuteDeploymentRequest = z.output<typeof MuteDeploymentRequestSchema>;
export type StopDeploymentRequest = z.output<typeof StopDeploymentRequestSchema>;
export type ResumeDeploymentRequest = z.output<typeof ResumeDeploymentRequestSchema>;
export type BacktestListQuery = z.output<typeof BacktestListQuerySchema>;
export type DeploymentListQuery = z.output<typeof DeploymentListQuerySchema>;
export type DeploymentEventsQuery = z.output<typeof DeploymentEventsQuerySchema>;
export type StrategyListQuery = z.output<typeof StrategyListQuerySchema>;
