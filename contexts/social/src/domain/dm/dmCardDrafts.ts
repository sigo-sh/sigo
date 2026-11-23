// 分享卡片载荷的构造（SIGLA-2145；SIG-159 两壳合一）：只把已格式化 / 已校验的只读数据搬进快照，
// 名义价值等派生由 dmCardView 算。
import type { DmCardInput } from "./dmCard";

export function orderDmCardOf(input: {
  readonly oid: number;
  readonly coin: string;
  readonly displayName: string;
  readonly isBuy: boolean;
  readonly directionLabel: string;
  readonly orderType: string;
  readonly isChaseLeg: boolean;
  readonly size: string;
  readonly originalSize: string;
  readonly limitPrice: string | null;
  readonly triggerPrice: string | null;
  readonly isTrigger: boolean;
  readonly isTrailingStop: boolean;
  readonly reduceOnly: boolean;
  readonly closesEntirePosition: boolean;
  readonly now: string;
}): DmCardInput {
  return {
    kind: "order",
    ref: String(input.oid),
    payload: {
      kind: "order",
      snapshotAt: input.now,
      coin: input.coin,
      displayName: input.displayName,
      isBuy: input.isBuy,
      directionLabel: input.directionLabel,
      orderType: input.isChaseLeg ? "Chase" : input.orderType,
      size: input.size,
      originalSize: input.originalSize,
      price: input.limitPrice,
      triggerPrice: input.triggerPrice,
      isTrigger: input.isTrigger,
      isTrailingStop: input.isTrailingStop,
      reduceOnly: input.reduceOnly,
      closesEntirePosition: input.closesEntirePosition,
    },
  };
}

export function marketDmCardOf(input: {
  readonly coin: string;
  readonly displayName: string;
  readonly markPrice: string;
  readonly oraclePrice: string;
  readonly change24hPct: string | null;
  readonly volume24hUsd: string | null;
  readonly openInterestUsd: string | null;
  readonly fundingRatePct: string | null;
  readonly now: string;
}): DmCardInput {
  return {
    kind: "market",
    ref: input.coin,
    payload: {
      kind: "market",
      snapshotAt: input.now,
      coin: input.coin,
      displayName: input.displayName,
      markPrice: input.markPrice,
      oraclePrice: input.oraclePrice,
      change24hPct: input.change24hPct,
      volume24hUsd: input.volume24hUsd,
      openInterestUsd: input.openInterestUsd,
      fundingRatePct: input.fundingRatePct,
    },
  };
}

export function botRunDmCardOf(input: {
  readonly botId: string;
  readonly botName: string;
  readonly runId: string;
  readonly title: string;
  readonly status: string;
  readonly model: string | null;
  readonly startedAt: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: string | null;
  readonly now: string;
}): DmCardInput {
  return {
    kind: "bot_run",
    ref: input.runId,
    payload: {
      kind: "bot_run",
      snapshotAt: input.now,
      botId: input.botId,
      botName: input.botName,
      runId: input.runId,
      title: input.title,
      status: input.status,
      model: input.model,
      startedAt: input.startedAt,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      costUsd: input.costUsd,
    },
  };
}
