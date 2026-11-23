/**
 * spotChannels — Spot context 的 WS 读 channel 声明（ChannelSpec，ADR-0008/0031）。
 *
 * 每个 channel = 纯数据 spec（key/open/decode）；decode 纯函数可脱离 transport 单测。
 * `SpotSubscriptionRepository` 只做 spec→cb 分派，`bindChannels` 收编 transport.shared 仪式。
 */
import { classifyMarket, type Address, type ChannelSpec, type Cloid } from "@sigla/shared-kernel";

import type {
  SpotTwapActive,
  SpotTwapHistoryEntry,
  SpotTwapSliceFillDto,
} from "../domain/account/SpotAccountDto";
import type { SpotAccountStateFields } from "../domain/account/SpotAccountState";
import { SpotFill } from "../domain/entities/SpotFill";
import { SpotOpenOrder, type SpotOpenOrderTif } from "../domain/entities/SpotOpenOrder";
import type { SpotAssetCtx } from "../domain/SpotAssetCtx";
import { mapSpotAccountState } from "./account/spotAccountMappers";
import {
  mapSpotTwapHistoryEntry,
  mapSpotTwapSliceFill,
  mapSpotTwapState,
  type SdkTwapHistoryEntry,
  type SdkTwapSliceFill,
  type SdkTwapState,
} from "./account/spotTwapMappers";

interface AllMidsPayload {
  readonly mids?: Readonly<Record<string, string>>;
}
interface WebData3Payload {
  readonly userState?: { readonly optOutOfSpotDusting?: boolean };
}
interface SpotStatePayload {
  readonly spotState?: Parameters<typeof mapSpotAccountState>[0];
}
interface ActiveSpotAssetCtxPayload {
  readonly coin: string;
  readonly ctx?: SpotAssetCtx;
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
interface TradePayload {
  readonly coin: string;
  readonly px: string;
  readonly sz: string;
  readonly side: "B" | "A";
  readonly hash: string;
  readonly time: number;
  readonly tid: number;
  readonly users?: ReadonlyArray<string>;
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
  /** WS `openOrders` 富 shape 才带；精简 shape 缺省。 */
  readonly tif?: SpotOpenOrderTif;
}
interface SdkUserFill {
  readonly cloid?: string | null;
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

/** 追加流 channel 的解码产物：DTO 批次 + 是否为首帧全量快照。 */
export interface SnapshotBatch<T> {
  readonly items: ReadonlyArray<T>;
  readonly isSnapshot: boolean;
}

export interface RawLevel {
  readonly px: string;
  readonly sz: string;
}
export interface SpotTrade {
  readonly px: string;
  readonly sz: string;
  readonly side: "buy" | "sell";
  readonly hash: string;
  readonly time: number;
  /** HL 成交身份；与 time + 当前 raw coin 共同唯一。 */
  readonly tid: number;
  /** `[buyer, seller]` 原始地址；REST 快照不保证带，读模型在 ACL 里容错解码。 */
  readonly users?: ReadonlyArray<string>;
}
export interface SpotL2BookSnapshot {
  readonly coin: string;
  readonly time: number;
  readonly bids: ReadonlyArray<RawLevel>;
  readonly asks: ReadonlyArray<RawLevel>;
}
/** 真实最优买卖价快照；单边空盘口由协议以 null 表达。 */
export interface SpotBboSnapshot {
  readonly coin: string;
  readonly time: number;
  readonly bid: RawLevel | null;
  readonly ask: RawLevel | null;
}
export interface SpotUserFill {
  readonly tid: number;
  readonly px: string;
  readonly sz: string;
  readonly cloid?: Cloid;
}
export interface SpotUserFillsBatch {
  readonly items: ReadonlyArray<SpotUserFill>;
  readonly isSnapshot: boolean;
}
export interface SpotAccountUserFillsBatch {
  readonly items: ReadonlyArray<SpotFill>;
  readonly isSnapshot: boolean;
}

/** l2Book 原始帧解码；raw Spot coin 不匹配即丢弃，供 legacy channel 与 grouping source 共用。 */
export function decodeSpotL2BookSnapshot(
  raw: unknown,
  coin: string,
): SpotL2BookSnapshot | undefined {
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

/** bbo 原始帧解码；与 grouped l2Book 走不同 WS channel，避免同 coin 帧互相污染。 */
export function decodeSpotBboSnapshot(raw: unknown, coin: string): SpotBboSnapshot | undefined {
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

function mapOpenOrder(raw: SdkOpenOrder): SpotOpenOrder {
  const cloid = raw.cloid ? (raw.cloid as Cloid) : undefined;
  return new SpotOpenOrder({
    oid: raw.oid,
    coin: raw.coin,
    side: raw.side === "B" ? "buy" : "sell",
    limitPx: raw.limitPx,
    sz: raw.sz,
    origSz: raw.origSz,
    timestamp: raw.timestamp,
    orderType: raw.orderType,
    ...(raw.tif !== undefined ? { tif: raw.tif } : {}),
    ...(cloid !== undefined ? { cloid } : {}),
  });
}

/** allMids 全量 map（与 perps 共享同一 transport key，不重复开连接）。 */
export const allMidsChannel: ChannelSpec<void, Readonly<Record<string, string>>> = {
  key: () => "allMids",
  open: (client, _args, emit, options) => client.allMids((data) => emit(data), options),
  decode: (raw) => (raw as AllMidsPayload).mids,
};

/**
 * spotState：用户现货余额快照（~5s 一帧全量，非增量），含完整精度 total/hold 与 PM 风险字段。
 *
 * 🔴 不要退回 `webData2`：该 WS 订阅已被 HL 下线（mainnet/testnet 双网实测回
 * `{"channel":"error","data":"Error parsing JSON into valid websocket request: …"}`），
 * 文档订阅清单里亦已无此条。实测中 WS `spotState` 与 HTTP `spotClearinghouseState` 逐字相同，
 * 且与官方前端 Balances 的 Total 逐字一致（Available = total − hold）；故 `SpotAccountRepository`
 * 的 60s 兜底也读 `spotClearinghouseState`（SIGLA-702 / SIGLA-704）。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
 */
export const spotStateChannel: ChannelSpec<Address, SpotAccountStateFields> = {
  key: (addr) => `spotState:${addr}`,
  open: (client, addr, emit, options) =>
    client.spotState({ user: addr }, (data) => emit(data), options),
  decode: (raw) => {
    const state = (raw as SpotStatePayload).spotState;
    return state === undefined ? undefined : mapSpotAccountState(state);
  },
};

/**
 * Spot Dusting 开关（SIGLA-1023）：webData3 `userState.optOutOfSpotDusting`，解出「dusting 是否开启」。
 *
 * HL 只在用户**退出**时下发该字段（SDK 类型 `optOutOfSpotDusting?: true`），缺省 = 已加入 = 开启；
 * 缺 `userState` 的帧丢弃，不臆造默认值。webData3 里只有**文档化**字段可依赖（官方警告未文档化字段
 * 会被移除，`webData2` 即先例）——本字段在文档订阅清单里有定义。
 *
 * ADR-0030「细 channel 胜出」的**有意例外**：文档化订阅里只有 webData3 带这个字段，没有更窄的 channel。
 * 胖聚合的代价在此收住——decode 只读 `userState` 一个布尔、不解析 `perpDexStates`；订阅只在设置面挂载时存在。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
 */
export const spotDustingChannel: ChannelSpec<Address, boolean> = {
  key: (addr) => `webData3:${addr}`,
  open: (client, addr, emit, options) =>
    client.webData3({ user: addr }, (data) => emit(data), options),
  decode: (raw) => {
    const userState = (raw as WebData3Payload).userState;
    return userState === undefined ? undefined : userState.optOutOfSpotDusting !== true;
  },
};

/** 盘口（l2Book）；coin 须为 HL spot pair identifier（如 "@147"），非显示名。 */
export const l2BookChannel: ChannelSpec<string, SpotL2BookSnapshot> = {
  key: (coin) => `l2Book:${coin}`,
  open: (client, coin, emit, options) => client.l2Book({ coin }, (data) => emit(data), options),
  decode: decodeSpotL2BookSnapshot,
};

/**
 * 独立真实 BBO；Spread 不得从带 grouping 的 l2Book 反推。
 * coin 须为 HL spot pair identifier（如 "@147"）；HL 官方 `bbo` 订阅同样受理现货 identifier。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
 */
export const bboChannel: ChannelSpec<string, SpotBboSnapshot> = {
  key: (coin) => `bbo:${coin}`,
  open: (client, coin, emit, options) => client.bbo({ coin }, (data) => emit(data), options),
  decode: decodeSpotBboSnapshot,
};

/** 最近成交（trades）；coin 须为 HL spot pair identifier（如 "@147"）。 */
export const tradesChannel: ChannelSpec<string, ReadonlyArray<SpotTrade>> = {
  key: (coin) => `trades:${coin}`,
  open: (client, coin, emit, options) => client.trades({ coin }, (data) => emit(data), options),
  decode: (raw, coin) => {
    if (!Array.isArray(raw)) return undefined;
    const arr = raw as ReadonlyArray<TradePayload>;
    return arr
      .filter((t) => t.coin === coin)
      .map((t) => ({
        px: t.px,
        sz: t.sz,
        side: t.side === "B" ? ("buy" as const) : ("sell" as const),
        hash: t.hash,
        time: t.time,
        tid: t.tid,
        ...(t.users === undefined ? {} : { users: t.users }),
      }));
  },
};

/**
 * 当前挂单（openOrders 含全品类），过滤出 spot coin 的单。
 * spot coin 通常为 `@{index}`，首个 pair 仍兼容 `BASE/QUOTE` 形态。
 */
export const openOrdersChannel: ChannelSpec<Address, ReadonlyArray<SpotOpenOrder>> = {
  key: (addr) => `openOrders:${addr}`,
  open: (client, addr, emit, options) =>
    client.openOrders({ user: addr }, (data) => emit(data), options),
  decode: (raw) => {
    const orders = (raw as { orders?: ReadonlyArray<SdkOpenOrder> }).orders;
    if (!orders) return undefined;
    return orders.filter((o) => classifyMarket(o.coin) === "spot").map(mapOpenOrder);
  },
};

/** 用户成交（userFills 含全品类），只保留 spot fill 并透传 snapshot 身份。 */
export const userFillsChannel: ChannelSpec<Address, SpotUserFillsBatch> = {
  key: (addr) => `userFills:${addr}`,
  open: (client, addr, emit, options) =>
    client.userFills({ user: addr }, (data) => emit(data), options),
  decode: (raw) => {
    const payload = raw as { fills?: ReadonlyArray<SdkUserFill>; isSnapshot?: boolean };
    const fills = payload.fills;
    if (!fills) return undefined;
    return {
      items: fills
        .filter((fill) => classifyMarket(fill.coin) === "spot")
        .map((fill) => ({
          tid: fill.tid,
          px: fill.px,
          sz: fill.sz,
          ...(fill.cloid ? { cloid: fill.cloid as Cloid } : {}),
        })),
      isSnapshot: payload.isSnapshot === true,
    };
  },
};

/** 账户活动完整成交投影；与 Chase channel 共用同一 userFills transport key。 */
export const accountUserFillsChannel: ChannelSpec<Address, SpotAccountUserFillsBatch> = {
  key: (addr) => `userFills:${addr}`,
  open: (client, addr, emit, options) =>
    client.userFills({ user: addr }, (data) => emit(data), options),
  decode: (raw) => {
    const payload = raw as { fills?: ReadonlyArray<SdkUserFill>; isSnapshot?: boolean };
    if (!payload.fills) return undefined;
    return {
      items: payload.fills
        .filter((fill) => classifyMarket(fill.coin) === "spot")
        .map(
          (fill) =>
            new SpotFill({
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

/** 全量 spot ctx 快照列表（spotAssetCtxs），每次推送替换全量。元素 coin = wsCoin（如 "@1035"）。 */
export const spotAssetCtxsChannel: ChannelSpec<void, ReadonlyArray<SpotAssetCtx>> = {
  key: () => "spotAssetCtxs",
  open: (client, _args, emit, options) => client.spotAssetCtxs((data) => emit(data), options),
  decode: (raw) => (Array.isArray(raw) ? (raw as ReadonlyArray<SpotAssetCtx>) : undefined),
};

/** 单 coin 实时 ctx（activeSpotAssetCtx）：markPx / prevDayPx / vol 等。coin 须为 wsCoin。 */
export const activeSpotAssetCtxChannel: ChannelSpec<string, SpotAssetCtx> = {
  key: (coin) => `activeSpotAssetCtx:${coin}`,
  open: (client, coin, emit, options) =>
    client.activeSpotAssetCtx({ coin }, (data) => emit(data), options),
  decode: (raw, coin) => {
    const p = raw as ActiveSpotAssetCtxPayload;
    return p.coin === coin && p.ctx ? p.ctx : undefined;
  },
};

/**
 * 运行中的 TWAP（twapStates，用户级含全品类）；每帧全量替换 `states: [twapId, state][]`，
 * 只留 spot 母单。与 perps 共享同一 transport key（refcount fan-out，不重复开订阅）。
 */
export const twapStatesChannel: ChannelSpec<Address, ReadonlyArray<SpotTwapActive>> = {
  key: (addr) => `twapStates:${addr}`,
  open: (client, addr, emit, options) =>
    client.twapStates({ user: addr }, (data) => emit(data), options),
  decode: (raw) => {
    const states = (raw as { states?: ReadonlyArray<readonly [number, SdkTwapState]> }).states;
    if (!states) return undefined;
    return states
      .filter(([, state]) => classifyMarket(state.coin) === "spot")
      .map(([twapId, state]) => ({ twapId, state: mapSpotTwapState(state) }));
  },
};

/** TWAP 历史（userTwapHistory，追加流）；只留 spot 母单，透传 isSnapshot。 */
export const userTwapHistoryChannel: ChannelSpec<Address, SnapshotBatch<SpotTwapHistoryEntry>> = {
  key: (addr) => `userTwapHistory:${addr}`,
  open: (client, addr, emit, options) =>
    client.userTwapHistory({ user: addr }, (data) => emit(data), options),
  decode: (raw) => {
    const payload = raw as { history?: ReadonlyArray<SdkTwapHistoryEntry>; isSnapshot?: boolean };
    if (!payload.history) return undefined;
    return {
      items: payload.history
        .filter((entry) => classifyMarket(entry.state.coin) === "spot")
        .map(mapSpotTwapHistoryEntry),
      isSnapshot: payload.isSnapshot === true,
    };
  },
};

/** TWAP 子单成交（userTwapSliceFills，追加流）；只留 spot 子单，保留母单 twapId。 */
export const userTwapSliceFillsChannel: ChannelSpec<
  Address,
  SnapshotBatch<SpotTwapSliceFillDto>
> = {
  key: (addr) => `userTwapSliceFills:${addr}`,
  open: (client, addr, emit, options) =>
    client.userTwapSliceFills({ user: addr }, (data) => emit(data), options),
  decode: (raw) => {
    const payload = raw as {
      twapSliceFills?: ReadonlyArray<SdkTwapSliceFill>;
      isSnapshot?: boolean;
    };
    if (!payload.twapSliceFills) return undefined;
    return {
      items: payload.twapSliceFills
        .filter(({ fill }) => classifyMarket(fill.coin) === "spot")
        .map(mapSpotTwapSliceFill),
      isSnapshot: payload.isSnapshot === true,
    };
  },
};
