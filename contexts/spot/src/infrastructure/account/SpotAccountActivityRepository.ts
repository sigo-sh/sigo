/**
 * SpotAccountActivityRepository — 现货订单 / 成交 / TWAP 的一次性 REST 读（服务端，`@sigla/spot/server` 门；bot
 * `hl__get_orders` / `hl__get_trade_history`，SIGLA-1823）。壳的实时挂单 / 成交走 WS channel，不经这里。
 *
 * HL 这几个 `/info` 读都是用户级、全品类（主 DEX + HIP-3 + spot + outcome），这里按 `classifyMarket(coin) === "spot"`
 * 只留现货。请求体刻意与 perps `/server` 门的同名读一致（`frontendOpenOrders` 带 `dex: "ALL_DEXS"`、`userFillsByTime`
 * 不聚合），bot 的在途合并只打一次上游。
 * - `frontendOpenOrders`：默认 dex 与 `ALL_DEXS` 都含 spot 挂单（文档「Spot open orders are only included with the first
 *   perp dex」；testnet 2026-10-30 实测 `ALL_DEXS` 同样带出 `PURR/USDC` 挂单）；
 * - `userFillsByTime`：单页 ≤ 2000、只能取到最近 10000 笔，按末条时间续页；**不含 TWAP 子单成交**（另读 `userTwapSliceFills`）。
 * 见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint
 */
import type { InfoClient } from "@nktkas/hyperliquid";

import {
  classifyMarket,
  readTimeRange,
  type Address,
  type Cloid,
} from "@sigla/shared-kernel/server";

import type {
  SpotOrderSnapshot,
  SpotOrderStatusEntry,
  SpotTwapHistoryEntry,
  SpotTwapSliceFillDto,
} from "../../domain/account/SpotAccountDto";
import type { SpotFillFields } from "../../domain/entities/SpotFill";
import {
  mapSpotTwapHistoryEntry,
  mapSpotTwapSliceFill,
  type SdkTwapHistoryEntry,
  type SdkTwapSliceFill,
} from "./spotTwapMappers";

/** 文档未写的全 DEX 哨兵值（同 perps `ALL_DEXS`，docs/spikes/hl-open-orders-all-dexs/FINDINGS.md）。 */
const ALL_DEXS = "ALL_DEXS";
const FILLS_BY_TIME_PAGE_SIZE = 2000;

interface SdkOrder {
  readonly oid: number;
  readonly cloid?: string | null;
  readonly coin: string;
  readonly side: "B" | "A";
  readonly limitPx: string;
  readonly sz: string;
  readonly origSz: string;
  readonly timestamp: number;
  readonly orderType: string;
  readonly tif?: string | null;
  readonly isTrigger: boolean;
  readonly triggerCondition: string;
  readonly triggerPx: string;
  readonly reduceOnly: boolean;
  readonly isPositionTpsl: boolean;
}

interface SdkOrderStatusEntry {
  readonly order: SdkOrder;
  readonly status: string;
  readonly statusTimestamp: number;
}

interface SdkFill {
  readonly oid: number;
  readonly tid: number;
  readonly coin: string;
  readonly side: "B" | "A";
  readonly px: string;
  readonly sz: string;
  readonly time: number;
  readonly crossed: boolean;
  readonly dir: string;
  readonly fee: string;
  readonly feeToken: string;
  readonly builderFee?: string;
  readonly closedPnl: string;
  readonly hash: string;
}

const isSpot = (coin: string): boolean => classifyMarket(coin) === "spot";

function mapOrder(raw: SdkOrder): SpotOrderSnapshot {
  return {
    oid: raw.oid,
    cloid: raw.cloid ?? null,
    coin: raw.coin,
    side: raw.side === "B" ? "buy" : "sell",
    limitPx: raw.limitPx,
    sz: raw.sz,
    origSz: raw.origSz,
    timestamp: raw.timestamp,
    orderType: raw.orderType,
    tif: raw.tif ?? null,
    isTrigger: raw.isTrigger,
    triggerCondition: raw.triggerCondition,
    triggerPx: raw.triggerPx,
    reduceOnly: raw.reduceOnly,
    isPositionTpsl: raw.isPositionTpsl,
  };
}

function mapStatusEntry(raw: SdkOrderStatusEntry): SpotOrderStatusEntry {
  return { order: mapOrder(raw.order), status: raw.status, statusTimestamp: raw.statusTimestamp };
}

function mapFill(raw: SdkFill): SpotFillFields {
  return {
    oid: raw.oid,
    tid: raw.tid,
    coin: raw.coin,
    side: raw.side === "B" ? "buy" : "sell",
    price: raw.px,
    size: raw.sz,
    timestamp: raw.time,
    crossed: raw.crossed,
    dir: raw.dir,
    fee: raw.fee,
    feeToken: raw.feeToken,
    ...(raw.builderFee !== undefined ? { builderFee: raw.builderFee } : {}),
    closedPnl: raw.closedPnl,
    hash: raw.hash,
  };
}

export class SpotAccountActivityRepository {
  private readonly client: InfoClient;

  constructor(client: InfoClient) {
    this.client = client;
  }

  async getOpenOrders(address: Address): Promise<ReadonlyArray<SpotOrderSnapshot>> {
    const raw = (await this.client.frontendOpenOrders({
      user: address,
      dex: ALL_DEXS,
    })) as unknown as ReadonlyArray<SdkOrder>;
    return raw.filter((order) => isSpot(order.coin)).map(mapOrder);
  }

  /** 历史订单（每个状态事件一条、至多最近 2000 条）中的现货单。 */
  async getHistoricalOrders(address: Address): Promise<ReadonlyArray<SpotOrderStatusEntry>> {
    const raw = (await this.client.historicalOrders(
      { user: address },
      undefined,
    )) as unknown as ReadonlyArray<SdkOrderStatusEntry>;
    return raw.filter((entry) => isSpot(entry.order.coin)).map(mapStatusEntry);
  }

  /**
   * 按 oid 或 cloid 单查（HL `orderStatus`，`oid` 字段两者都收）；`unknownOid` 或该单不是现货 → null。
   * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-order-status-by-oid-or-cloid
   */
  async getOrderStatus(
    address: Address,
    oid: number | Cloid,
  ): Promise<SpotOrderStatusEntry | null> {
    const response = await this.client.orderStatus({ user: address, oid });
    if (response.status === "unknownOid") return null;
    const entry = mapStatusEntry(response.order);
    return isSpot(entry.order.coin) ? entry : null;
  }

  /** 时间窗 `[startTime, endTime]` 内的现货成交（逐笔；满页按末条时间续页，按 tid 去重）。不含 TWAP 子单。 */
  async getFillsInWindow(
    address: Address,
    startTime: number,
    endTime: number,
  ): Promise<ReadonlyArray<SpotFillFields>> {
    const rows = await readTimeRange(
      async (start, end) => {
        const raw = (await this.client.userFillsByTime({
          user: address,
          startTime: start,
          endTime: end,
        })) as unknown as ReadonlyArray<SdkFill>;
        return {
          rows: raw,
          isFull: raw.length >= FILLS_BY_TIME_PAGE_SIZE,
          lastTime: raw.at(-1)?.time ?? null,
        };
      },
      startTime,
      endTime,
    );
    const byTid = new Map<number, SdkFill>();
    for (const row of rows) if (isSpot(row.coin)) byTid.set(row.tid, row);
    return [...byTid.values()].map(mapFill);
  }

  /** TWAP 历史（`twapHistory`，每条 = 一次状态事件 + 创建时快照）中的现货母单。 */
  async getTwapHistory(address: Address): Promise<ReadonlyArray<SpotTwapHistoryEntry>> {
    const raw = (await this.client.twapHistory({
      user: address,
    })) as unknown as ReadonlyArray<SdkTwapHistoryEntry>;
    return raw.filter((entry) => isSpot(entry.state.coin)).map(mapSpotTwapHistoryEntry);
  }

  /** TWAP 子单成交（`userTwapSliceFills`，至多最近 2000 条）中的现货子单，保留母单 `twapId`。 */
  async getTwapSliceFills(address: Address): Promise<ReadonlyArray<SpotTwapSliceFillDto>> {
    const raw = (await this.client.userTwapSliceFills({
      user: address,
    })) as unknown as ReadonlyArray<SdkTwapSliceFill>;
    return raw.filter(({ fill }) => isSpot(fill.coin)).map(mapSpotTwapSliceFill);
  }
}
