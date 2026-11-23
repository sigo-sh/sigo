/**
 * perpsChannels — Perps context 的 WS 读 channel 声明（ChannelSpec，ADR-0008/0031）。
 *
 * 每个 channel = 纯数据 spec（key/open/decode）。decode 是**纯函数**（cast raw → 按
 * coin/addr 过滤 → map 成 DTO），脱离 transport 可直接单测——此前逃逸在 repo 方法里
 * 的 bug 面（过滤/映射）由此获得覆盖。`PerpsSubscriptionRepository` 只做 spec→cb 分派。
 *
 * 例外：`subscribeAccountSummary` 是 perp+spot 两 channel 的跨帧合并，非单 channel decode，
 * 保留在 repo 手写（deletion test：它挣得起自己）。
 */
import { classifyMarket, type Address, type ChannelSpec } from "@sigla/shared-kernel";

import type {
  OpenOrder,
  TwapActive,
  TwapHistoryEntry,
  UserFill,
  UserFunding,
} from "../../domain/entities/AccountDto";
import type { AssetCtx } from "../../domain/entities/AssetCtx";
import type { RecentTrade } from "../../domain/entities/RecentTrade";
import { TradeCapacity } from "../../domain/entities/TradeCapacity";
import {
  mapOpenOrder,
  mapTradeCapacity,
  mapTwapActive,
  mapTwapHistoryEntry,
  mapUserFill,
  mapWsUserFunding,
  type SdkActiveAssetData,
  type SdkOpenOrder,
  type SdkTwapHistoryEntry,
  type SdkTwapState,
  type SdkUserFill,
  type SdkWsUserFunding,
} from "../accountMappers";
import { ALL_DEXS } from "../allDexsSentinel";
import { mapRecentTrade, type RecentTradeWire } from "../recentTradeMapper";
import { decodeAllDexsAssetCtxs, type AllDexsAssetCtxsFrame } from "./allDexsAssetCtxs";

// —— 行情层 channel 的 raw payload（WS 推送的最小结构）——
interface AllMidsPayload {
  readonly mids?: Readonly<Record<string, string>>;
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
interface BboPayload {
  readonly coin: string;
  readonly time: number;
  readonly bbo: readonly [L2Lvl | null, L2Lvl | null];
}
interface ActiveAssetCtxPayload {
  readonly coin: string;
  readonly ctx: AssetCtx;
}

/** `activeAssetData` 的订阅参数：既要 user 也要 coin。 */
export interface ActiveAssetDataArgs {
  readonly user: Address;
  readonly coin: string;
}

/** L2 档位（px/sz 字符串，对应 @sigla/widgets L2Level）。 */
export interface RawLevel {
  readonly px: string;
  readonly sz: string;
}
/** 解码后的盘口快照（单次推送）。 */
export interface L2BookSnapshot {
  readonly coin: string;
  readonly time: number;
  readonly bids: ReadonlyArray<RawLevel>;
  readonly asks: ReadonlyArray<RawLevel>;
}
/** 真实最优买卖价快照；单边空盘口由协议以 null 表达。 */
export interface BboSnapshot {
  readonly coin: string;
  readonly time: number;
  readonly bid: RawLevel | null;
  readonly ask: RawLevel | null;
}
/** 兼容既有 Published Language 命名；实体由 domain RecentTrade 表达。 */
export type PerpTrade = RecentTrade;

/** l2Book 原始帧解码；coin 不匹配即丢弃，供 legacy ChannelSpec 与 grouping source 共用。 */
export function decodeL2BookSnapshot(raw: unknown, coin: string): L2BookSnapshot | undefined {
  const payload = raw as L2BookPayload;
  if (payload.coin !== coin) return undefined;
  const toLevels = (side: ReadonlyArray<L2Lvl>): RawLevel[] =>
    side.map((level) => ({ px: level.px, sz: level.sz }));
  return {
    coin: payload.coin,
    time: payload.time,
    bids: toLevels(payload.levels[0]),
    asks: toLevels(payload.levels[1]),
  };
}

/** bbo 原始帧解码；与 grouped l2Book 使用不同 WS channel，避免同 coin 帧互相污染。 */
export function decodeBboSnapshot(raw: unknown, coin: string): BboSnapshot | undefined {
  const payload = raw as BboPayload;
  if (payload.coin !== coin) return undefined;
  const toLevel = (level: L2Lvl | null): RawLevel | null =>
    level === null ? null : { px: level.px, sz: level.sz };
  return {
    coin: payload.coin,
    time: payload.time,
    bid: toLevel(payload.bbo[0]),
    ask: toLevel(payload.bbo[1]),
  };
}

/** 追加流 channel 的解码产物：DTO 批次 + 是否为首帧全量快照。 */
export interface SnapshotBatch<T> {
  readonly items: ReadonlyArray<T>;
  readonly isSnapshot: boolean;
}

// ---------------------------------------------------------------------------
// 行情层 channel（无账户维度）
// ---------------------------------------------------------------------------

/**
 * allMids 全量 map（F1：含 spot `@{index}` key；消费方按裸 coin 索引天然只取 perps）。
 *
 * `dex` 为 HL 可选参数——缺省（`undefined`）订主 DEX；传 builder-deployed（HIP-3）dex
 * 名字时单独一条订阅，返回 map 的 key 已带该 dex 前缀（如 `xyz:TSLA`，mainnet 实测核验，
 * 与 `PerpMarket.coin` 同构，直接按 coin 索引即可，无需再拼前缀）。
 * 见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
 * （"If not provided, then the first perp dex is used"）。
 */
export const allMidsChannel: ChannelSpec<string | undefined, Readonly<Record<string, string>>> = {
  key: (dex) => (dex === undefined ? "allMids" : `allMids:${dex}`),
  open: (client, dex, emit, options) =>
    dex === undefined
      ? client.allMids((data) => emit(data), options)
      : client.allMids({ dex }, (data) => emit(data), options),
  decode: (raw) => (raw as AllMidsPayload).mids,
};

/** 旧默认精度盘口 channel；新盘口 UI 统一经 `HlBookSource` 订服务端 grouping。 */
export const l2BookChannel: ChannelSpec<string, L2BookSnapshot> = {
  key: (coin) => `l2Book:${coin}`,
  open: (client, coin, emit, options) => client.l2Book({ coin }, (data) => emit(data), options),
  decode: decodeL2BookSnapshot,
};

/** 独立真实 BBO；Chase 与 Spread 不得从带 grouping 的 l2Book 推断。 */
export const bboChannel: ChannelSpec<string, BboSnapshot> = {
  key: (coin) => `bbo:${coin}`,
  open: (client, coin, emit, options) => client.bbo({ coin }, (data) => emit(data), options),
  decode: decodeBboSnapshot,
};

/** 最近成交（trades）；buy/sell 归一化，按 coin 过滤。 */
export const tradesChannel: ChannelSpec<string, ReadonlyArray<PerpTrade>> = {
  key: (coin) => `trades:${coin}`,
  open: (client, coin, emit, options) => client.trades({ coin }, (data) => emit(data), options),
  decode: (raw, coin) => {
    // 先 Array.isArray（raw 是 unknown）再 cast——避免对已类型化数组用 Array.isArray
    // 被窄化成 any[]（type-aware unsafe-access）。
    if (!Array.isArray(raw)) return undefined;
    const arr = raw as ReadonlyArray<RecentTradeWire>;
    return arr.filter((trade) => trade.coin === coin).map(mapRecentTrade);
  },
};

/** 单市场实时 ctx（activeAssetCtx）：markPx / funding / OI / 24h vol 等。 */
export const assetCtxChannel: ChannelSpec<string, AssetCtx> = {
  key: (coin) => `activeAssetCtx:${coin}`,
  open: (client, coin, emit, options) =>
    client.activeAssetCtx({ coin }, (data) => emit(data), options),
  decode: (raw, coin) => {
    const p = raw as ActiveAssetCtxPayload;
    return p.coin === coin && p.ctx ? p.ctx : undefined;
  },
};

/**
 * 全部 perp dex 的 ctx（allDexsAssetCtxs，ADR-0152）：约 15s 一帧全量快照，只带 dex 名 + ctx 数组，
 * coin 名由消费方按下标对齐 universe（见 `joinAllDexsAssetCtxs`）。全市场表的唯一 ctx 来源。
 */
export const allDexsAssetCtxsChannel: ChannelSpec<void, AllDexsAssetCtxsFrame> = {
  key: () => "allDexsAssetCtxs",
  open: (client, _args, emit, options) => client.allDexsAssetCtxs((data) => emit(data), options),
  decode: decodeAllDexsAssetCtxs,
};

/**
 * 逐方向额度（activeAssetData）：单 (user, coin) 的 Available / Max，**服务端按买卖两侧各算一份**。
 * 既非纯行情（要 user）也非纯账户（要 coin），故 args 是复合键（SIGLA-70）。
 */
export const activeAssetDataChannel: ChannelSpec<ActiveAssetDataArgs, TradeCapacity> = {
  key: ({ user, coin }) => `activeAssetData:${user}:${coin}`,
  open: (client, { user, coin }, emit, options) =>
    client.activeAssetData({ user, coin }, (data) => emit(data), options),
  decode: (raw, { coin }) => {
    const p = raw as SdkActiveAssetData | undefined;
    // HL 每个 (user, coin) 一条订阅，理论上不会串台；仍按 coin 过滤兜底（同 activeAssetCtx）。
    if (!p || p.coin !== coin || !p.availableToTrade || !p.maxTradeSzs || !p.leverage) {
      return undefined;
    }
    return new TradeCapacity(mapTradeCapacity(p));
  },
};

// ---------------------------------------------------------------------------
// 账户层 channel（按 user Address；ADR-0015 #05）
// ---------------------------------------------------------------------------

/**
 * 当前挂单（openOrders 含全品类）；只解码 perp DTO（与 getOpenOrders 同形）。
 * `dex: ALL_DEXS` 见 {@link ALL_DEXS}（SIGLA-1290，省略默认只覆盖第一个 perp DEX）。
 *
 * key 带 `ALL_DEXS`、不能跟 spot/outcome 的 `openOrders:${addr}` 撞车（同 SIGLA-1224 allMids
 * 隔离）——spot/outcome 仍订默认 dex（HL 文档：spot 挂单只在第一个 perp DEX 下返回，
 * 它们不能跟着改走 ALL_DEXS，否则反而丢自己的单）。`transport.shared` 按 key 字面值复用
 * 底层订阅，key 撞车会让三个 context 谁先订谁决定实际传的 `dex`，非确定。
 */
export const openOrdersChannel: ChannelSpec<Address, ReadonlyArray<OpenOrder>> = {
  key: (addr) => `openOrders:${ALL_DEXS}:${addr}`,
  open: (client, addr, emit, options) =>
    client.openOrders({ user: addr, dex: ALL_DEXS }, (data) => emit(data), options),
  decode: (raw) => {
    const orders = (raw as { orders?: ReadonlyArray<SdkOpenOrder> }).orders;
    return orders
      ? orders.filter((order) => classifyMarket(order.coin) === "perp").map(mapOpenOrder)
      : undefined;
  },
};

/** 成交（userFills，追加流）；首帧 isSnapshot 全量，后续增量——透传给消费方决定替换/追加。 */
export const userFillsChannel: ChannelSpec<Address, SnapshotBatch<UserFill>> = {
  key: (addr) => `userFills:${addr}`,
  open: (client, addr, emit, options) =>
    client.userFills({ user: addr }, (data) => emit(data), options),
  decode: (raw) => {
    const p = raw as { fills?: ReadonlyArray<SdkUserFill>; isSnapshot?: boolean };
    return p.fills
      ? {
          items: p.fills.filter((fill) => classifyMarket(fill.coin) === "perp").map(mapUserFill),
          isSnapshot: p.isSnapshot === true,
        }
      : undefined;
  },
};

/**
 * 资金费结算（userFundings，追加流）；append-only 账本，快照与增量对消费方等价——
 * 一律并集合并，故不透传 isSnapshot。
 */
export const userFundingsChannel: ChannelSpec<Address, ReadonlyArray<UserFunding>> = {
  key: (addr) => `userFundings:${addr}`,
  open: (client, addr, emit, options) =>
    client.userFundings({ user: addr }, (data) => emit(data), options),
  decode: (raw) => {
    const p = raw as { fundings?: ReadonlyArray<SdkWsUserFunding> };
    return p.fundings ? p.fundings.map(mapWsUserFunding) : undefined;
  },
};

/** Active TWAP 状态（twapStates）；每帧全量替换 `states: [twapId, state][]` → TwapActive[]。 */
export const twapStatesChannel: ChannelSpec<Address, ReadonlyArray<TwapActive>> = {
  key: (addr) => `twapStates:${addr}`,
  open: (client, addr, emit, options) =>
    client.twapStates({ user: addr }, (data) => emit(data), options),
  decode: (raw) => {
    const p = raw as { states?: ReadonlyArray<readonly [number, SdkTwapState]> };
    return p.states ? p.states.map(mapTwapActive) : undefined;
  },
};

/** TWAP 历史（userTwapHistory，追加流）；透传 isSnapshot（对齐 userFills）。 */
export const userTwapHistoryChannel: ChannelSpec<Address, SnapshotBatch<TwapHistoryEntry>> = {
  key: (addr) => `userTwapHistory:${addr}`,
  open: (client, addr, emit, options) =>
    client.userTwapHistory({ user: addr }, (data) => emit(data), options),
  decode: (raw) => {
    const p = raw as { history?: ReadonlyArray<SdkTwapHistoryEntry>; isSnapshot?: boolean };
    return p.history
      ? { items: p.history.map(mapTwapHistoryEntry), isSnapshot: p.isSnapshot === true }
      : undefined;
  },
};

/** TWAP 子单成交（userTwapSliceFills，追加流）；取 `.fill` 归一为 UserFill，透传 isSnapshot。 */
export const userTwapSliceFillsChannel: ChannelSpec<Address, SnapshotBatch<UserFill>> = {
  key: (addr) => `userTwapSliceFills:${addr}`,
  open: (client, addr, emit, options) =>
    client.userTwapSliceFills({ user: addr }, (data) => emit(data), options),
  decode: (raw) => {
    const p = raw as {
      twapSliceFills?: ReadonlyArray<{ readonly fill: SdkUserFill }>;
      isSnapshot?: boolean;
    };
    return p.twapSliceFills
      ? {
          items: p.twapSliceFills.map((f) => mapUserFill(f.fill)),
          isSnapshot: p.isSnapshot === true,
        }
      : undefined;
  },
};
