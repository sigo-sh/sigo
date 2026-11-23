import { z } from "zod";

/**
 * strategy 实盘写的线上形状（SIGLA-2041）：写请求与写结果。原是 apps/bot 命名入口 `StrategyWriteRpc` 的入出参；SIG-90 起 strategy 直连交易执行
 * 环境（`TradeExecutionRpc`），那个入口已删（契约描述符随之下线，见 `scripts/release/contract-compat.waivers.json`），形状仍供部署视图
 *（待提交 / 结果不明的写）复用。宽进（ADR-0319 §4）：未知字段剥掉不拒，新增字段必须可缺省；业务规则由领域 `LiveWriteRequestSchema` 判。
 */

const coin = z.string();
const decimal = z.string();

const liveWriteKey = z.object({
  barOpenTime: z.number(),
  seq: z.number(),
  /** 幂等键的命名空间：缺省 = 收盘下单。 */
  source: z.exactOptional(z.enum(["sync", "lifecycle", "breakout_sync", "breakout_replace"])),
});

const liveWriteAction = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("order"),
    coin,
    side: z.enum(["buy", "sell"]),
    size: decimal,
    type: z.enum(["ioc", "gtc"]),
    limitPx: decimal.nullable(),
    /** 突破开仓的触发价；IOC 为 stop-market，GTC 为 stop-limit。 */
    triggerPx: z.exactOptional(decimal),
    /** 突破反手单的 wire 数量中用于冲销旧仓的数量。 */
    reversalSize: z.exactOptional(decimal),
    reduceOnly: z.boolean(),
  }),
  z.object({
    kind: z.literal("position_tpsl"),
    coin,
    tpTriggerPx: decimal.nullable(),
    slTriggerPx: decimal.nullable(),
  }),
  z.object({
    kind: z.literal("trailing_stop"),
    coin,
    retracementPx: decimal,
    activationPx: decimal.nullable(),
  }),
  z.object({ kind: z.literal("cancel"), coin, oids: z.array(z.number()) }),
  z.object({
    kind: z.literal("set_leverage"),
    coin,
    leverage: z.number(),
    isolated: z.literal(true),
  }),
]);

/** 一次实盘写（领域类型 `LiveWriteRequest` 的线上形状）。 */
export const liveWriteRequestWireSchema = z.object({
  deploymentId: z.string(),
  key: liveWriteKey,
  /** 部署覆盖层的输入（spec §12 第 3 条）：Bot 闸用它做「只能更严」的检查。 */
  override: z.object({ coin, leverage: z.number(), maxOrderNotionalUsd: decimal }),
  action: liveWriteAction,
});

const breakoutFallback = {
  breakoutFallback: z.exactOptional(z.literal("trigger_already_crossed")),
};
const fill = {
  cloid: z.string(),
  oid: z.number(),
  filledSize: decimal,
  avgPx: decimal,
  fee: z.exactOptional(decimal),
};

/** 写结果（领域类型 `LiveWriteOutcome` 的线上形状）。 */
export const liveWriteOutcomeWireSchema = z.discriminatedUnion("status", [
  z.object({
    ...breakoutFallback,
    status: z.literal("applied"),
    orders: z.exactOptional(
      z.array(
        z.object({
          oid: z.number(),
          cloid: z.string().nullable(),
          role: z.enum(["tp", "sl", "trailing"]),
        }),
      ),
    ),
  }),
  z.object({ ...breakoutFallback, status: z.literal("filled"), ...fill }),
  z.object({ ...breakoutFallback, status: z.literal("partially_filled"), ...fill }),
  z.object({
    ...breakoutFallback,
    status: z.literal("resting"),
    cloid: z.string(),
    oid: z.number(),
  }),
  z.object({
    ...breakoutFallback,
    status: z.literal("rejected"),
    cloid: z.string().nullable(),
    reason: z.string(),
  }),
  z.object({ ...breakoutFallback, status: z.literal("denied"), reasons: z.array(z.string()) }),
  z.object({ ...breakoutFallback, status: z.literal("unknown"), cloid: z.string() }),
]);
