/**
 * HL 流水 wire → Vault Account State 流水记录的解码（vaults 自己的 ACL，不在 kernel 集中解码）。
 *
 * - 挂单：WS `openOrders` 订阅帧 `{ user, orders }`
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
 * - 订单历史：info `historicalOrders`（至多 2000 条）
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-a-users-historical-orders
 * - TWAP：WS `twapStates` 帧 `{ user, states: [twapId, state][] }`；info `twapHistory`（`time` 是秒）、
 *   `userTwapSliceFills`（`[{ fill, twapId }]`）
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint
 * - 成交：info `userFills`（至多 2000 条）/ WS `userFills` 帧 `{ user, fills, isSnapshot? }`
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-a-users-fills
 * - 资金费：info `userFunding`（`[{ time, hash, delta: { type: "funding", … } }]`）/ WS `userFundings` 帧
 *   `{ user, fundings: [{ time, coin, usdc, szi, fundingRate }] }`
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-a-users-funding-history-or-non-funding-ledger-updates
 *
 * 只收 perp 记录（`classifyMarket(coin) === "perp"`，与 perps 账户读同口径）。缺字段 / 形状不对的条目跳过
 * （不抛错，不拿 0 顶替）；整份不成形返回 null。
 */
import { classifyMarket, type Address } from "@sigla/shared-kernel";

import type {
  VaultActiveTwap,
  VaultAttachedTpslOrder,
  VaultFill,
  VaultFunding,
  VaultHistoricalOrder,
  VaultOpenOrder,
  VaultOpenOrdersFrame,
  VaultOrderSide,
  VaultOrderTimeInForce,
  VaultTwapHistoryEntry,
  VaultTwapState,
  VaultTwapStatus,
} from "../domain/VaultAccountActivity";
import { isRecord, wireDecimal } from "./vaultAccountWire";

/** HL `openOrders` 订阅 / `frontendOpenOrders` 每个地址的条数上限（2026-10-05 mainnet 实测）。 */
const HL_OPEN_ORDERS_PER_USER_LIMIT = 100;

const TIME_IN_FORCE: ReadonlySet<string> = new Set([
  "Gtc",
  "Ioc",
  "Alo",
  "FrontendMarket",
  "LiquidationMarket",
]);

const TWAP_STATUSES: ReadonlySet<string> = new Set<VaultTwapStatus>([
  "finished",
  "activated",
  "terminated",
  "error",
  "waitingForTrigger",
  "stopped",
]);

function wireSide(value: unknown): VaultOrderSide | null {
  if (value === "B") return "buy";
  if (value === "A") return "sell";
  return null;
}

function isPerpCoin(coin: unknown): coin is string {
  return typeof coin === "string" && classifyMarket(coin) === "perp";
}

function decodeAttachedLeg(raw: unknown): VaultAttachedTpslOrder | null {
  if (!isRecord(raw)) return null;
  const { orderType, triggerCondition } = raw;
  const triggerPx = wireDecimal(raw["triggerPx"]);
  const limitPx = wireDecimal(raw["limitPx"]);
  const sz = wireDecimal(raw["sz"]);
  if (
    typeof orderType !== "string" ||
    typeof triggerCondition !== "string" ||
    triggerPx === null ||
    limitPx === null ||
    sz === null
  ) {
    return null;
  }
  return { orderType, triggerCondition, triggerPx, limitPx, sz };
}

function decodeOrder(address: Address, raw: unknown): VaultOpenOrder | null {
  if (!isRecord(raw) || !isPerpCoin(raw["coin"])) return null;
  const { coin, oid, timestamp, orderType, triggerCondition, tif } = raw;
  const side = wireSide(raw["side"]);
  const limitPx = wireDecimal(raw["limitPx"]);
  const sz = wireDecimal(raw["sz"]);
  const origSz = wireDecimal(raw["origSz"]);
  const triggerPx = wireDecimal(raw["triggerPx"]);
  if (
    typeof oid !== "number" ||
    typeof timestamp !== "number" ||
    typeof orderType !== "string" ||
    typeof triggerCondition !== "string" ||
    side === null ||
    limitPx === null ||
    sz === null ||
    origSz === null ||
    triggerPx === null
  ) {
    return null;
  }
  const children = Array.isArray(raw["children"]) ? raw["children"] : [];
  return {
    address,
    oid,
    coin,
    side,
    limitPx,
    sz,
    origSz,
    timestamp,
    reduceOnly: raw["reduceOnly"] === true,
    orderType,
    triggerCondition,
    triggerPx,
    tif: typeof tif === "string" && TIME_IN_FORCE.has(tif) ? (tif as VaultOrderTimeInForce) : null,
    isPositionTpsl: raw["isPositionTpsl"] === true,
    attachedTpslLegs: children.flatMap((child: unknown) => {
      const leg = decodeAttachedLeg(child);
      return leg === null ? [] : [leg];
    }),
  };
}

/** 解码一个地址的 `openOrders` 订阅帧。截断按**原始条数**判（含被过滤掉的非 perp 单）。 */
export function decodeVaultOpenOrdersFrame(
  address: Address,
  raw: unknown,
): VaultOpenOrdersFrame | null {
  if (!isRecord(raw) || !Array.isArray(raw["orders"])) return null;
  const wireOrders: readonly unknown[] = raw["orders"];
  return {
    orders: wireOrders.flatMap((entry) => {
      const order = decodeOrder(address, entry);
      return order === null ? [] : [order];
    }),
    isTruncated: wireOrders.length >= HL_OPEN_ORDERS_PER_USER_LIMIT,
  };
}

/** 解码一个地址的 `historicalOrders`。 */
export function decodeVaultHistoricalOrders(
  address: Address,
  raw: unknown,
): readonly VaultHistoricalOrder[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.flatMap((entry: unknown) => {
    if (!isRecord(entry)) return [];
    const { status, statusTimestamp } = entry;
    const order = decodeOrder(address, entry["order"]);
    if (order === null || typeof status !== "string" || typeof statusTimestamp !== "number") {
      return [];
    }
    return [{ address, order, status, statusTimestamp }];
  });
}

function decodeTwapState(raw: unknown): VaultTwapState | null {
  if (!isRecord(raw) || !isPerpCoin(raw["coin"])) return null;
  const { coin, minutes, randomize, reduceOnly, timestamp, trigger } = raw;
  const side = wireSide(raw["side"]);
  const sz = wireDecimal(raw["sz"]);
  const executedSz = wireDecimal(raw["executedSz"]);
  const executedNtl = wireDecimal(raw["executedNtl"]);
  if (
    typeof minutes !== "number" ||
    typeof randomize !== "boolean" ||
    typeof reduceOnly !== "boolean" ||
    typeof timestamp !== "number" ||
    side === null ||
    sz === null ||
    executedSz === null ||
    executedNtl === null
  ) {
    return null;
  }
  // 触发价 / 止价：官方文档未列，testnet wire 实测存在（docs/spikes/hl-twap-trigger/FINDINGS.md），可选。
  const triggerPx = isRecord(trigger) ? wireDecimal(trigger["px"]) : null;
  const stopPx = wireDecimal(raw["stopPx"]);
  return {
    coin,
    side,
    sz,
    executedSz,
    executedNtl,
    minutes,
    randomize,
    reduceOnly,
    timestamp,
    ...(triggerPx !== null ? { triggerPx } : {}),
    ...(stopPx !== null ? { stopPx } : {}),
  };
}

/** 解码一个地址的 `twapStates` 订阅帧。 */
export function decodeVaultActiveTwaps(
  address: Address,
  raw: unknown,
): readonly VaultActiveTwap[] | null {
  if (!isRecord(raw) || !Array.isArray(raw["states"])) return null;
  const states: readonly unknown[] = raw["states"];
  return states.flatMap((entry: unknown) => {
    if (!Array.isArray(entry)) return [];
    const tuple: readonly unknown[] = entry;
    const twapId = tuple[0];
    const state = decodeTwapState(tuple[1]);
    return typeof twapId === "number" && state !== null ? [{ address, twapId, state }] : [];
  });
}

/** 解码一个地址的 `twapHistory`。 */
export function decodeVaultTwapHistory(
  address: Address,
  raw: unknown,
): readonly VaultTwapHistoryEntry[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.flatMap((entry: unknown): VaultTwapHistoryEntry[] => {
    if (!isRecord(entry) || !isRecord(entry["status"])) return [];
    const { time, twapId } = entry;
    const wireStatus = entry["status"]["status"];
    const description = entry["status"]["description"];
    const state = decodeTwapState(entry["state"]);
    if (typeof time !== "number" || typeof wireStatus !== "string" || state === null) return [];
    const status = TWAP_STATUSES.has(wireStatus) ? (wireStatus as VaultTwapStatus) : "unknown";
    return [
      {
        address,
        time: time * 1000,
        state,
        status,
        ...(status === "error" && typeof description === "string"
          ? { errorDescription: description }
          : {}),
        ...(typeof twapId === "number" ? { twapId } : {}),
      },
    ];
  });
}

function decodeFill(address: Address, raw: unknown): VaultFill | null {
  if (!isRecord(raw) || !isPerpCoin(raw["coin"])) return null;
  const { coin, oid, tid, time, hash, dir } = raw;
  const side = wireSide(raw["side"]);
  const px = wireDecimal(raw["px"]);
  const sz = wireDecimal(raw["sz"]);
  const fee = wireDecimal(raw["fee"]);
  const closedPnl = wireDecimal(raw["closedPnl"]);
  const builderFee = wireDecimal(raw["builderFee"]);
  if (
    typeof oid !== "number" ||
    typeof tid !== "number" ||
    typeof time !== "number" ||
    typeof hash !== "string" ||
    side === null ||
    px === null ||
    sz === null ||
    fee === null ||
    closedPnl === null
  ) {
    return null;
  }
  return {
    address,
    oid,
    tid,
    coin,
    side,
    px,
    sz,
    timestamp: time,
    crossed: raw["crossed"] === true,
    ...(typeof dir === "string" ? { dir } : {}),
    fee,
    ...(builderFee !== null ? { builderFee } : {}),
    closedPnl,
    hash,
  };
}

/** 解码一个地址的 `userTwapSliceFills`（取 `.fill`，twapId 不展示）。 */
export function decodeVaultTwapSliceFills(
  address: Address,
  raw: unknown,
): readonly VaultFill[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.flatMap((entry: unknown) => {
    if (!isRecord(entry)) return [];
    const fill = decodeFill(address, entry["fill"]);
    return fill === null ? [] : [fill];
  });
}

function decodeFillList(address: Address, raw: unknown): readonly VaultFill[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.flatMap((entry: unknown) => {
    const fill = decodeFill(address, entry);
    return fill === null ? [] : [fill];
  });
}

/** 解码一个地址的 info `userFills`（聚合与否同形）。 */
export function decodeVaultUserFills(address: Address, raw: unknown): readonly VaultFill[] | null {
  return decodeFillList(address, raw);
}

/** 解码一个地址的 WS `userFills` 帧（快照与增量同形，消费方一律按 tid 求并集）。 */
export function decodeVaultFillsFrame(address: Address, raw: unknown): readonly VaultFill[] | null {
  return isRecord(raw) ? decodeFillList(address, raw["fills"]) : null;
}

/** 资金费条目（WS 扁平条目 / info `delta` 去掉外层后同形）；`time` 由调用方给。 */
function decodeFunding(address: Address, time: unknown, raw: unknown): VaultFunding | null {
  if (!isRecord(raw) || !isPerpCoin(raw["coin"]) || typeof time !== "number") return null;
  const usdc = wireDecimal(raw["usdc"]);
  const szi = wireDecimal(raw["szi"]);
  const fundingRate = wireDecimal(raw["fundingRate"]);
  if (usdc === null || szi === null || fundingRate === null) return null;
  return { address, time, coin: raw["coin"], usdc, szi, fundingRate };
}

/** 解码一个地址的 info `userFunding`（只认 `delta.type === "funding"`）。 */
export function decodeVaultFundingHistory(
  address: Address,
  raw: unknown,
): readonly VaultFunding[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.flatMap((entry: unknown) => {
    if (!isRecord(entry) || !isRecord(entry["delta"]) || entry["delta"]["type"] !== "funding") {
      return [];
    }
    const funding = decodeFunding(address, entry["time"], entry["delta"]);
    return funding === null ? [] : [funding];
  });
}

/** 解码一个地址的 WS `userFundings` 帧。 */
export function decodeVaultFundingsFrame(
  address: Address,
  raw: unknown,
): readonly VaultFunding[] | null {
  if (!isRecord(raw) || !Array.isArray(raw["fundings"])) return null;
  const fundings: readonly unknown[] = raw["fundings"];
  return fundings.flatMap((entry: unknown) => {
    const funding = isRecord(entry) ? decodeFunding(address, entry["time"], entry) : null;
    return funding === null ? [] : [funding];
  });
}
