/**
 * accountMappers — HL clearinghouseState / openOrders / userFills 响应 → perps domain DTO。
 * 忠实迁自 trade-core NktkasInfoRepository（保留 testnet 对账验证过的 unified 权益逻辑）。
 * 结构化 SDK 类型（不硬绑 valibot schema），纯函数。
 */
import BigNumber from "bignumber.js";

import type { Address, Cloid } from "@sigla/shared-kernel";

import type {
  AccountPosition,
  AccountState,
  HistoricalOrderEntry,
  OpenOrder,
  OpenOrderTimeInForce,
  TwapActive,
  TwapHistoryEntry,
  TwapStateDto,
  UserFill,
  UserFunding,
} from "../domain/entities/AccountDto";
import type { PerpsDexAccountRiskSlice } from "../domain/entities/PerpsAccountRiskSlice";
import type { TradeCapacityFields } from "../domain/entities/TradeCapacity";

const CLOID_REGEX = /^0x[a-f0-9]{32}$/i;
function toCloidOrUndef(v: string | null | undefined): Cloid | undefined {
  if (v === undefined || v === null) return undefined;
  return CLOID_REGEX.test(v) ? (v as Cloid) : undefined;
}
function sideFromHl(side: "B" | "A"): "buy" | "sell" {
  return side === "B" ? "buy" : "sell";
}

/** USDC 的 spot token index（mainnet / testnet 均为 0，创世 token；实测 `spotMeta.tokens[0]`）。 */
const USDC_SPOT_TOKEN_ID = 0;

// —— 结构化 SDK 响应形态（最小子集）——
interface SdkAssetPosition {
  readonly position: {
    readonly coin: string;
    readonly szi: string;
    readonly entryPx: string;
    readonly leverage: {
      readonly value: number;
      readonly type: "cross" | "isolated";
      /** 逐仓现金腿（cross 仓无此字段）。 */
      readonly rawUsd?: string;
    };
    readonly liquidationPx?: string | null;
    readonly unrealizedPnl?: string;
    readonly marginUsed?: string;
    readonly cumFunding?: {
      readonly allTime: string;
      readonly sinceOpen: string;
      readonly sinceChange: string;
    };
  };
}
export interface SdkClearinghouseState {
  readonly marginSummary: {
    readonly accountValue: string;
    readonly totalMarginUsed: string;
    /** 全持仓名义价值合计（账户杠杆派生用；旧响应可能缺）。 */
    readonly totalNtlPos?: string;
  };
  /** Cross-only summary；isolated collateral 不计入该 accountValue。旧响应可能缺。 */
  readonly crossMarginSummary?: {
    readonly accountValue: string;
  };
  /** 账户维持保证金（账户健康卡用；旧响应可能缺）。 */
  readonly crossMaintenanceMarginUsed?: string;
  readonly withdrawable: string;
  readonly assetPositions: ReadonlyArray<SdkAssetPosition>;
}

interface SdkAllDexClearinghouseState {
  readonly marginSummary: {
    readonly accountValue: string;
    readonly totalNtlPos: string;
  };
  readonly crossMarginSummary: {
    readonly accountValue: string;
    readonly totalNtlPos: string;
  };
  readonly crossMaintenanceMarginUsed: string;
  /** 该 DEX 自己的可提现额（`clearinghouseState.withdrawable`，SIGLA-1311 逐仓加保证金上限分支用）。 */
  readonly withdrawable: string;
  readonly assetPositions: ReadonlyArray<{
    readonly position: {
      readonly coin: string;
      readonly leverage: { readonly type: "cross" | "isolated" };
      readonly marginUsed: string;
      readonly unrealizedPnl: string;
    };
  }>;
}
export interface SdkSpotClearinghouseState {
  readonly balances: ReadonlyArray<{
    readonly coin: string;
    readonly total: string;
    /** 被挂单 / 保证金占用的数量；旧 fixture 可缺省。 */
    readonly hold?: string;
    /** unified / portfolioMargin 的 spot 实际占用量；存在时优先于 hold，0 同样有效。 */
    readonly spotHold?: string;
    /** token id；`tokenToAvailableAfterMaintenance` 用它做键（outcome 腿无此字段）。 */
    readonly token?: number;
  }>;
  /** `[tokenId, 可用额]`；仅 unified / portfolio margin 账户带。 */
  readonly tokenToAvailableAfterMaintenance?: ReadonlyArray<readonly [number, string]>;
}
/**
 * HL `activeAssetData`（WS 订阅 + `/info` 同形）：单 (user, coin) 的逐方向额度。
 * 数组下标恒 `[buy, sell]`（HL 侧 Bid/Ask）。
 */
export interface SdkActiveAssetData {
  readonly coin: string;
  readonly availableToTrade: readonly [string, string];
  readonly maxTradeSzs: readonly [string, string];
  readonly markPx: string;
  readonly leverage:
    | { readonly type: "cross"; readonly value: number }
    | { readonly type: "isolated"; readonly value: number; readonly rawUsd?: string };
}

export function mapTradeCapacity(raw: SdkActiveAssetData): TradeCapacityFields {
  return {
    coin: raw.coin,
    availableToTrade: raw.availableToTrade,
    maxTradeSzs: raw.maxTradeSzs,
    markPx: raw.markPx,
    tradingMode: { marginMode: raw.leverage.type, leverage: raw.leverage.value },
  };
}

export interface SdkOpenOrder {
  readonly oid: number;
  readonly cloid?: string | null;
  readonly coin: string;
  readonly side: "B" | "A";
  readonly limitPx: string;
  readonly sz: string;
  readonly origSz: string;
  readonly timestamp: number;
  readonly reduceOnly?: boolean;
  readonly orderType: string;
  readonly triggerCondition: string;
  /** 触发价（frontendOpenOrders.triggerPx）；非触发单 HL 回 "0"。 */
  readonly triggerPx: string;
  readonly tif: OpenOrderTimeInForce;
  readonly isPositionTpsl: boolean;
  readonly children?: ReadonlyArray<{
    readonly orderType: string;
    readonly triggerCondition: string;
    readonly triggerPx: string;
    readonly limitPx: string;
    readonly sz: string;
  }>;
}
export interface SdkHistoricalOrderEntry {
  readonly order: SdkOpenOrder;
  readonly status: string;
  readonly statusTimestamp: number;
}
export interface SdkUserFill {
  readonly oid: number;
  readonly cloid?: string | null;
  readonly tid: number;
  readonly coin: string;
  readonly side: "B" | "A";
  readonly px: string;
  readonly sz: string;
  readonly time: number;
  readonly crossed?: boolean;
  readonly dir?: string;
  readonly fee: string;
  readonly builderFee?: string;
  readonly closedPnl: string;
  readonly hash: string;
}

/** REST `userFunding` 条目（funding 字段嵌在 `delta` 里）。 */
export interface SdkUserFundingEntry {
  readonly time: number;
  readonly delta: {
    readonly coin: string;
    readonly usdc: string;
    readonly szi: string;
    readonly fundingRate: string;
  };
}
/** WS `userFundings` 条目（REST `delta` 的扁平版，自带 time）。 */
export interface SdkWsUserFunding {
  readonly time: number;
  readonly coin: string;
  readonly usdc: string;
  readonly szi: string;
  readonly fundingRate: string;
}

export function mapAccountPosition(raw: SdkAssetPosition): AccountPosition {
  const p = raw.position;
  return {
    coin: p.coin,
    szi: p.szi,
    entryPx: p.entryPx,
    leverage: p.leverage.value,
    marginMode: p.leverage.type,
    ...(p.liquidationPx !== undefined ? { liquidationPx: p.liquidationPx } : {}),
    ...(p.marginUsed !== undefined ? { marginUsed: p.marginUsed } : {}),
    ...(p.cumFunding !== undefined
      ? {
          cumFunding: {
            allTime: p.cumFunding.allTime,
            sinceOpen: p.cumFunding.sinceOpen,
            sinceChange: p.cumFunding.sinceChange,
          },
        }
      : {}),
    ...(p.leverage.rawUsd !== undefined ? { rawUsd: p.leverage.rawUsd } : {}),
  };
}

export function mapAccountState(
  addr: Address,
  raw: SdkClearinghouseState,
  spot?: SdkSpotClearinghouseState,
): AccountState {
  // unified 账户：USDC 真实余额在 spot；未传 spot 则不带 spot 维度（entity 回退纯 perp 口径）。
  const usdcBalance = spot?.balances.find((b) => b.coin === "USDC");
  const spotUsdc = usdcBalance?.total;
  const spotUsdcHold = usdcBalance?.spotHold ?? usdcBalance?.hold;
  // 抵押 token 的服务端可用额，键是 token id。优先用 balances 里 USDC 那行的 id；
  // **余额行可能不存在**（portfolio margin 下 USDC 余额为 0 但可用额很大，正是最该取准的那一档）
  // → 回退 USDC 的 spot token index 常量。官方那边键是 `perpDex.collateralToken`，需要 spotMeta
  // 做 id→name 映射；我们只支持主 perp dex（抵押恒 USDC），直接用 id 即可，不引 spotMeta 依赖。
  const collateralTokenId = usdcBalance?.token ?? USDC_SPOT_TOKEN_ID;
  const availableAfterMaintenance = spot?.tokenToAvailableAfterMaintenance?.find(
    ([id]) => id === collateralTokenId,
  )?.[1];
  const totalUnrealizedPnl = raw.assetPositions.reduce(
    (acc, ap) => acc.plus(new BigNumber(ap.position.unrealizedPnl || 0)),
    new BigNumber(0),
  );
  return {
    address: addr,
    accountValue: raw.marginSummary.accountValue,
    totalMarginUsed: raw.marginSummary.totalMarginUsed,
    withdrawable: raw.withdrawable,
    positions: raw.assetPositions.map(mapAccountPosition),
    ...(spotUsdc !== undefined ? { spotUsdcTotal: spotUsdc } : {}),
    ...(spotUsdcHold !== undefined ? { spotUsdcHold } : {}),
    totalUnrealizedPnl: totalUnrealizedPnl.toFixed(),
    ...(raw.crossMarginSummary !== undefined
      ? { crossAccountValue: raw.crossMarginSummary.accountValue }
      : {}),
    ...(raw.crossMaintenanceMarginUsed !== undefined
      ? { maintenanceMarginUsed: raw.crossMaintenanceMarginUsed }
      : {}),
    ...(raw.marginSummary.totalNtlPos !== undefined
      ? { totalNotional: raw.marginSummary.totalNtlPos }
      : {}),
    ...(availableAfterMaintenance !== undefined ? { availableAfterMaintenance } : {}),
  };
}

export function mapPerpsDexAccountRiskSlice(
  dex: string,
  raw: SdkAllDexClearinghouseState,
): PerpsDexAccountRiskSlice {
  const positions = raw.assetPositions.map(({ position }) => ({
    coin: position.coin,
    marginMode: position.leverage.type,
    marginUsed: new BigNumber(position.marginUsed),
    unrealizedPnl: new BigNumber(position.unrealizedPnl),
  }));
  const isolatedMargin = positions.reduce(
    (total, position) =>
      position.marginMode === "isolated" ? total.plus(position.marginUsed) : total,
    new BigNumber(0),
  );

  return {
    dex,
    marginSummary: {
      accountValue: new BigNumber(raw.marginSummary.accountValue),
      totalNotionalPosition: new BigNumber(raw.marginSummary.totalNtlPos),
    },
    crossMarginSummary: {
      accountValue: new BigNumber(raw.crossMarginSummary.accountValue),
      totalNotionalPosition: new BigNumber(raw.crossMarginSummary.totalNtlPos),
    },
    crossMaintenanceMargin: new BigNumber(raw.crossMaintenanceMarginUsed),
    withdrawable: new BigNumber(raw.withdrawable),
    isolatedMargin,
    positions,
  };
}

export function mapOpenOrder(raw: SdkOpenOrder): OpenOrder {
  const cloid = toCloidOrUndef(raw.cloid);
  return {
    oid: raw.oid,
    coin: raw.coin,
    side: sideFromHl(raw.side),
    limitPx: raw.limitPx,
    sz: raw.sz,
    origSz: raw.origSz,
    timestamp: raw.timestamp,
    reduceOnly: raw.reduceOnly === true,
    orderType: raw.orderType,
    triggerCondition: raw.triggerCondition,
    triggerPx: raw.triggerPx,
    tif: raw.tif,
    isPositionTpsl: raw.isPositionTpsl,
    attachedTpslLegs: (raw.children ?? []).map((child) => ({
      orderType: child.orderType,
      triggerCondition: child.triggerCondition,
      triggerPx: child.triggerPx,
      limitPx: child.limitPx,
      sz: child.sz,
    })),
    ...(cloid !== undefined ? { cloid } : {}),
  };
}

export function mapHistoricalOrderEntry(raw: SdkHistoricalOrderEntry): HistoricalOrderEntry {
  return {
    order: mapOpenOrder(raw.order),
    status: raw.status,
    statusTimestamp: raw.statusTimestamp,
  };
}

export function mapUserFundingEntry(raw: SdkUserFundingEntry): UserFunding {
  return {
    time: raw.time,
    coin: raw.delta.coin,
    usdc: raw.delta.usdc,
    szi: raw.delta.szi,
    fundingRate: raw.delta.fundingRate,
  };
}

export function mapWsUserFunding(raw: SdkWsUserFunding): UserFunding {
  return {
    time: raw.time,
    coin: raw.coin,
    usdc: raw.usdc,
    szi: raw.szi,
    fundingRate: raw.fundingRate,
  };
}

export function mapUserFill(raw: SdkUserFill): UserFill {
  const cloid = toCloidOrUndef(raw.cloid);
  return {
    oid: raw.oid,
    tid: raw.tid,
    coin: raw.coin,
    side: sideFromHl(raw.side),
    px: raw.px,
    sz: raw.sz,
    timestamp: raw.time,
    crossed: raw.crossed === true,
    fee: raw.fee,
    closedPnl: raw.closedPnl,
    hash: raw.hash,
    ...(raw.builderFee !== undefined ? { builderFee: raw.builderFee } : {}),
    ...(raw.dir !== undefined ? { dir: raw.dir } : {}),
    ...(cloid !== undefined ? { cloid } : {}),
  };
}

// —— TWAP（twapStates 订阅 / twapHistory / userTwapSliceFills）——
export interface SdkTwapState {
  readonly coin: string;
  readonly side: "B" | "A";
  readonly sz: string;
  readonly executedSz: string;
  readonly executedNtl: string;
  readonly minutes: number;
  readonly randomize: boolean;
  readonly reduceOnly: boolean;
  readonly timestamp: number;
  /**
   * 触发价（带触发条件的 TWAP；触发后 HL 置 null）与止价（`stopPx`）。官方 info-endpoint 文档
   * 未列出这两个字段，testnet `twapHistory` wire 实测存在，见 docs/spikes/hl-twap-trigger/FINDINGS.md；
   * 旧形状不带它们，故为可选。
   */
  readonly trigger?: { readonly px: string; readonly above: boolean } | null;
  readonly stopPx?: string | null;
}
/** twapHistory 条目 / WS userTwapHistory 项。 */
export interface SdkTwapHistoryEntry {
  /** 创建时间（秒 since epoch）。 */
  readonly time: number;
  readonly state: SdkTwapState;
  /**
   * 文档写到的四态之外，testnet 实测还有 `waitingForTrigger` / `stopped`（同上 FINDINGS）；
   * 类型收 `string` 由 mapper 收敛，不信任 wire 只发枚举内的值。
   */
  readonly status:
    { readonly status: string } | { readonly status: "error"; readonly description: string };
  readonly twapId?: number;
}

const KNOWN_TWAP_STATUSES: ReadonlySet<string> = new Set<TwapHistoryEntry["status"]>([
  "activated",
  "finished",
  "terminated",
  "error",
  "waitingForTrigger",
  "stopped",
]);

/** wire 状态 → 领域状态；未枚举的值收敛为 `unknown`，不让越界字符串漏进穷尽映射。 */
function mapTwapStatus(status: string): TwapHistoryEntry["status"] {
  return KNOWN_TWAP_STATUSES.has(status) ? (status as TwapHistoryEntry["status"]) : "unknown";
}

function mapTwapState(raw: SdkTwapState): TwapStateDto {
  return {
    coin: raw.coin,
    side: sideFromHl(raw.side),
    sz: raw.sz,
    executedSz: raw.executedSz,
    executedNtl: raw.executedNtl,
    minutes: raw.minutes,
    randomize: raw.randomize,
    reduceOnly: raw.reduceOnly,
    timestamp: raw.timestamp,
    ...(raw.trigger ? { triggerPx: raw.trigger.px } : {}),
    ...(raw.stopPx ? { stopPx: raw.stopPx } : {}),
  };
}

/** twapStates 订阅项 `[twapId, state]` 元组 → TwapActive。 */
export function mapTwapActive(raw: readonly [number, SdkTwapState]): TwapActive {
  return { twapId: raw[0], state: mapTwapState(raw[1]) };
}

/** twapHistory 条目 → TwapHistoryEntry（秒→ms、status 摊平）。 */
export function mapTwapHistoryEntry(raw: SdkTwapHistoryEntry): TwapHistoryEntry {
  const status = mapTwapStatus(raw.status.status);
  return {
    time: raw.time * 1000,
    state: mapTwapState(raw.state),
    status,
    ...(status === "error" && "description" in raw.status
      ? { errorDescription: raw.status.description }
      : {}),
    ...(raw.twapId !== undefined ? { twapId: raw.twapId } : {}),
  };
}
