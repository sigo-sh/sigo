/**
 * outcomeChannels — Outcome context 的 WS 读 channel 声明（ChannelSpec，ADR-0008/0031）。
 *
 * 每个 channel = 纯数据 spec（key/open/decode）；decode 纯函数可脱离 transport 单测。
 * `OutcomeSubscriptionRepository` 只做 spec→cb 分派，`bindChannels` 收编 transport.shared 仪式。
 */
import { classifyMarket, type Address, type ChannelSpec, type Cloid } from "@sigla/shared-kernel";

import type { OutcomeBalanceFields } from "../domain/entities/OutcomeBalance";
import { OutcomeFill } from "../domain/entities/OutcomeFill";
import { isOutcomeCoin } from "../domain/entities/OutcomeQuestion";
import type { OutcomeAssetCtx } from "../domain/entities/OutcomeTicker";
import { normalizeOutcomeBalances } from "./normalizeOutcomeBalances";

export interface L2BookSnapshot {
  readonly coin: string;
  readonly time: number;
  readonly bids: ReadonlyArray<{ readonly px: string; readonly sz: string }>;
  readonly asks: ReadonlyArray<{ readonly px: string; readonly sz: string }>;
}

/** Outcome 挂单 DTO（来自 HL openOrders WS channel，过滤出 outcome coin 的单）。 */
export interface OutcomeOpenOrder {
  readonly oid: number;
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly limitPx: string;
  readonly sz: string;
  readonly origSz: string;
  readonly timestamp: number;
  readonly orderType: string;
  readonly cloid?: Cloid;
}

/** 最近成交（方向已归一化为 buy/sell）。 */
export interface OutcomeTrade {
  readonly coin: string;
  readonly px: string;
  readonly sz: string;
  readonly side: "buy" | "sell";
  readonly hash: string;
  readonly time: number;
}

interface AllMidsPayload {
  readonly mids?: Readonly<Record<string, string>>;
}
interface SpotStatePayload {
  readonly spotState?: {
    readonly balances: ReadonlyArray<{
      readonly coin: string;
      readonly token?: number;
      readonly total: string;
      readonly hold: string;
      readonly entryNtl?: string;
    }>;
  };
}
interface SdkOpenOrder {
  readonly oid: number;
  readonly cloid?: string | null;
  readonly coin: string;
  readonly side: "B" | "A";
  readonly limitPx: string;
  readonly sz: string;
  readonly origSz: string;
  readonly timestamp: number;
  readonly orderType: string;
}
interface SdkUserFill {
  readonly oid: number;
  readonly tid: number;
  readonly coin: string;
  readonly side: "B" | "A";
  readonly px: string;
  readonly sz: string;
  readonly time: number;
  readonly crossed: boolean;
  readonly dir?: string;
  readonly fee: string;
  readonly feeToken: string;
  readonly builderFee?: string;
  readonly closedPnl: string;
  readonly hash: string;
}
export interface OutcomeUserFillsBatch {
  readonly items: ReadonlyArray<OutcomeFill>;
  readonly isSnapshot: boolean;
}
interface L2Lvl {
  readonly px: string;
  readonly sz: string;
  readonly n: number;
}
interface L2BookPayload {
  readonly coin: string;
  readonly time: number;
  readonly levels: readonly [ReadonlyArray<L2Lvl>, ReadonlyArray<L2Lvl>];
}
interface TradePayload {
  readonly coin: string;
  readonly px: string;
  readonly sz: string;
  readonly side: "A" | "B";
  readonly hash: string;
  readonly time: number;
}

/** l2Book 原始帧解码；raw Outcome coin 不匹配即丢弃，供 legacy channel 与 grouping source 共用。 */
export function decodeOutcomeL2BookSnapshot(
  raw: unknown,
  coin: string,
): L2BookSnapshot | undefined {
  const payload = raw as L2BookPayload;
  if (payload.coin !== coin) return undefined;
  const toLevels = (side: ReadonlyArray<L2Lvl>) =>
    side.map((level) => ({ px: level.px, sz: level.sz }));
  return {
    coin: payload.coin,
    time: payload.time,
    bids: toLevels(payload.levels[0]),
    asks: toLevels(payload.levels[1]),
  };
}

/** 盘口（l2Book）；按 coin 过滤。 */
export const l2BookChannel: ChannelSpec<string, L2BookSnapshot> = {
  key: (coin) => `l2Book:${coin}`,
  open: (client, coin, emit, options) => client.l2Book({ coin }, (data) => emit(data), options),
  decode: decodeOutcomeL2BookSnapshot,
};

/** allMids 全量 map（供 MidsFeed 合帧写 store）。与 spot/perps 共享同一 transport key。 */
export const allMidsChannel: ChannelSpec<void, Readonly<Record<string, string>>> = {
  key: () => "allMids",
  open: (client, _args, emit, options) => client.allMids((data) => emit(data), options),
  decode: (raw) => (raw as AllMidsPayload).mids,
};

/** Outcome 订 activeAssetCtx，HL 实际回 activeSpotAssetCtx；解码归本 context。 */
export const outcomeAssetCtxChannel: ChannelSpec<string, OutcomeAssetCtx> = {
  key: (coin) => `activeAssetCtx:${coin}`,
  // SDK 此方法仍发送 type:activeAssetCtx，但监听 activeSpotAssetCtx 回包，不能用 perp 方法。
  open: (client, coin, emit, options) =>
    client.activeSpotAssetCtx({ coin }, (data) => emit(data), options),
  decode: (raw, coin) => {
    if (typeof raw !== "object" || raw === null) return undefined;
    const payload = raw as { coin?: unknown; ctx?: unknown };
    if (payload.coin !== coin || typeof payload.ctx !== "object" || payload.ctx === null)
      return undefined;
    const ctx = payload.ctx as Record<string, unknown>;
    // null 表示缺失；非空非法类型留作无效输入，避免 mid 被误当缺失后回退 mark。
    const decimal = (field: string): string | null =>
      typeof ctx[field] === "string" ? ctx[field] : ctx[field] == null ? null : "";
    return {
      coin,
      markPx: decimal("markPx"),
      midPx: decimal("midPx"),
      prevDayPx: decimal("prevDayPx"),
      dayNtlVlm: decimal("dayNtlVlm"),
      dayBaseVlm: decimal("dayBaseVlm"),
      circulatingSupply: decimal("circulatingSupply"),
    };
  },
};

/** spotState WS：用户余额快照（含 quoteToken 与 outcome token 持仓）。 */
export const spotStateChannel: ChannelSpec<Address, ReadonlyArray<OutcomeBalanceFields>> = {
  key: (addr) => `spotState:${addr}`,
  open: (client, addr, emit, options) =>
    client.spotState({ user: addr }, (data) => emit(data), options),
  decode: (raw) => {
    const balances = (raw as SpotStatePayload).spotState?.balances;
    return balances === undefined ? undefined : normalizeOutcomeBalances(balances);
  },
};

/**
 * 当前挂单（openOrders channel 含全品类），过滤出 outcome coin 的单（`#` 前缀）。
 * 供 OutcomeOrderSession reconcile。
 */
export const openOrdersChannel: ChannelSpec<Address, ReadonlyArray<OutcomeOpenOrder>> = {
  key: (addr) => `openOrders:${addr}`,
  open: (client, addr, emit, options) =>
    client.openOrders({ user: addr }, (data) => emit(data), options),
  decode: (raw) => {
    const orders = (raw as { orders?: ReadonlyArray<SdkOpenOrder> }).orders;
    if (!orders) return undefined;
    return orders
      .filter((o) => classifyMarket(o.coin) === "outcome")
      .map((o) => {
        const cloid = o.cloid ? (o.cloid as Cloid) : undefined;
        return {
          oid: o.oid,
          coin: o.coin,
          side: o.side === "B" ? ("buy" as const) : ("sell" as const),
          limitPx: o.limitPx,
          sz: o.sz,
          origSz: o.origSz,
          timestamp: o.timestamp,
          orderType: o.orderType,
          ...(cloid !== undefined ? { cloid } : {}),
        };
      });
  },
};

/** 用户成交（userFills 含全品类），只保留 Outcome fill 并透传 snapshot 身份。 */
export const userFillsChannel: ChannelSpec<Address, OutcomeUserFillsBatch> = {
  key: (addr) => `userFills:${addr}`,
  open: (client, addr, emit, options) =>
    client.userFills({ user: addr }, (data) => emit(data), options),
  decode: (raw) => {
    const payload = raw as { fills?: ReadonlyArray<SdkUserFill>; isSnapshot?: boolean };
    if (!payload.fills) return undefined;
    return {
      items: payload.fills
        .filter((fill) => classifyMarket(fill.coin) === "outcome")
        .map(
          (fill) =>
            new OutcomeFill({
              oid: fill.oid,
              tid: fill.tid,
              coin: fill.coin,
              side: fill.side === "B" ? "buy" : "sell",
              price: fill.px,
              size: fill.sz,
              timestamp: fill.time,
              crossed: fill.crossed,
              ...(fill.dir !== undefined ? { dir: fill.dir } : {}),
              fee: fill.fee,
              feeToken: fill.feeToken,
              ...(fill.builderFee !== undefined ? { builderFee: fill.builderFee } : {}),
              closedPnl: fill.closedPnl,
              hash: fill.hash,
            }),
        ),
      isSnapshot: payload.isSnapshot === true,
    };
  },
};

/** `spotAssetCtxs` 全市场帧里单条 ctx 的 outcome 投影所需字段（字段任一缺失即整条跳过）。 */
export interface OutcomeCtxFrameEntry {
  readonly coin: string;
  readonly markPx: string;
  readonly dayNtlVlm: string;
  readonly circulatingSupply: string;
}

function decodeOutcomeCtxFrameEntry(entry: unknown): OutcomeCtxFrameEntry | undefined {
  if (typeof entry !== "object" || entry === null) return undefined;
  const { coin, markPx, dayNtlVlm, circulatingSupply } = entry as Record<string, unknown>;
  if (
    typeof coin !== "string" ||
    !isOutcomeCoin(coin) ||
    typeof markPx !== "string" ||
    typeof dayNtlVlm !== "string" ||
    typeof circulatingSupply !== "string"
  ) {
    return undefined;
  }
  return { coin, markPx, dayNtlVlm, circulatingSupply };
}

/**
 * 全市场 spot ctx 帧（`spotAssetCtxs`），只留 outcome coin（`#n`）。供浏览 universe 的概率 /
 * 量 / OI 实时化（SIGLA-1360），取代 REST `spotMetaAndAssetCtxs` 的 30s 轮询。
 *
 * 该 channel 官方文档零覆盖，形状取自 `contexts/spot` 的同款声明（SIGLA-699 已 spike，~15s
 * 一帧，按 coin 建 map、不按下标对齐）；本 context 按惯例（见 `allMidsChannel`）独立声明同一
 * `key`，`transport.shared` 按 key 去重，不新开连接、不重复订阅（ADR-0008）。SIGLA-1360 spike
 * 实测（2026-10-12，testnet）确认该帧确实含 `#` 前缀的 outcome coin，与 REST 返回同一份全量
 * 数组、仅传输方式不同。
 */
export const outcomeCtxsChannel: ChannelSpec<void, ReadonlyArray<OutcomeCtxFrameEntry>> = {
  key: () => "spotAssetCtxs",
  open: (client, _args, emit, options) => client.spotAssetCtxs((data) => emit(data), options),
  decode: (raw) =>
    Array.isArray(raw)
      ? raw.flatMap((entry) => decodeOutcomeCtxFrameEntry(entry) ?? [])
      : undefined,
};

/** 最近成交（trades）；HL 推全量快照 + 增量批，side B/A 归一化，按 coin 过滤。 */
export const tradesChannel: ChannelSpec<string, ReadonlyArray<OutcomeTrade>> = {
  key: (coin) => `trades:${coin}`,
  open: (client, coin, emit, options) => client.trades({ coin }, (data) => emit(data), options),
  decode: (raw, coin) => {
    if (!Array.isArray(raw)) return undefined;
    const arr = raw as ReadonlyArray<TradePayload>;
    return arr
      .filter((t) => t.coin === coin)
      .map((t) => ({
        coin: t.coin,
        px: t.px,
        sz: t.sz,
        side: t.side === "B" ? ("buy" as const) : ("sell" as const),
        hash: t.hash,
        time: t.time,
      }));
  },
};
