/* eslint-disable @typescript-eslint/require-await -- 内存替身：异步端口（`HlOrderGateway` / `AgentApprovalGateway` 等）的同步实现，原在 __fixtures__ 下不跑 type-aware 规则 */
import BigNumber from "bignumber.js";

import type { PerpOrderMarket } from "@sigla/perps/server";
import type { Address, HlOrderStatus } from "@sigla/shared-kernel/server";

import type { HlReaders } from "../venues/hl/read/hlReaders";
import type {
  HlCancelOutcome,
  HlDefaultOutcome,
  HlOrderGateway,
  HlPlaceOutcome,
  HlTrailingStopOutcome,
  HlTwapOutcome,
} from "../venues/hl/write/core/hlOrderPorts";

// 写管线主缝的 HL 替身（SIGLA-1832，SIG-87 从 bot 的写管线夹具搬来）：行情 / orderStatus / `/exchange` 全在内存里按脚本答。

/** 内存版 HL：主 DEX 行情 + 已收下的订单（按 cloid），`/exchange` 按脚本答。 */
export class FakeHl implements HlOrderGateway {
  mark = "100000";
  /** 依次读到的 mark（读完回落 `mark`）：模拟报价与执行前重报之间价格在动。 */
  marks: string[] = [];
  /** 每次读行情时回调（`reads` 从 1 计）：下单第 1 次是建意图的报价，第 2 次是执行前重报。 */
  onMarkRead: (reads: number) => void = () => undefined;
  private markReads = 0;
  /** 账户近 24 h 盈亏（HL portfolio day 的 pnlHistory 首尾差）；null = 读失败。 */
  dayPnl: string | null = "0";
  /** `portfolioHistory` 被读了几次（日亏只在开仓时读，SIG-24）。 */
  portfolioReads = 0;
  readonly orders = new Map<string, { oid: number; status: string; origSz: string; sz: string }>();
  readonly placed: Parameters<HlOrderGateway["place"]>[0][] = [];
  /** 主 DEX 仓位（coin → 带符号数量，正 = 多）。 */
  readonly positions = new Map<string, string>();
  /** 挂单（按 oid）：撤单把 `status` 置 canceled；`sz` = 剩余量。 */
  readonly book = new Map<
    number,
    {
      coin: string;
      side: "buy" | "sell";
      limitPx: string;
      sz: string;
      origSz: string;
      status: string;
      statusTimestamp: number;
      cloid: string | null;
      /** 触发单 / 整仓 TP/SL / trailing（SIGLA-1837）；缺省 = 普通限价挂单。 */
      orderType?: string;
      triggerPx?: string;
      reduceOnly?: boolean;
      isPositionTpsl?: boolean;
    }
  >();
  readonly modified: Parameters<HlOrderGateway["batchModify"]>[0][] = [];
  /** `l2Book` 快照（undefined = 读不到）。 */
  book1: { bids: { px: string; sz: string }[]; asks: { px: string; sz: string }[] } | undefined =
    undefined;
  readonly positionTpsls: Parameters<HlOrderGateway["placePositionTpsl"]>[0][] = [];
  readonly trailings: Parameters<HlOrderGateway["trailingStop"]>[0][] = [];
  /** 下一次改单怎么答：`ok` = 照实改 / `cross` = 撤了原单、新单被 post-only 拒（实测）/ `unknown` = 改了但回执丢了 / `hang`。 */
  nextModify: "ok" | "cross" | "unknown" | "hang" = "ok";
  /** 下一次 positionTpsl / trailing 怎么答。 */
  nextTpsl: "ok" | "rejected" = "ok";
  nextTrailing: "ok" | "rejected" | "unknown" = "ok";
  /** 运行中 / 已终止的 TWAP 事件（twapHistory，time 为秒；`state` 缺省 = 买 0.01 / 30 min / timestamp 1）。 */
  readonly twapEvents: {
    time: number;
    status: string;
    twapId: number;
    coin: string;
    state?: { side: "buy" | "sell"; sz: string; minutes: number; timestamp: number };
  }[] = [];
  /** SIGLA-1838：`twapOrder` / `updateIsolatedMargin` / `updateLeverage` 的提交记录与下一次怎么答。 */
  readonly twaps: Parameters<HlOrderGateway["placeTwap"]>[0][] = [];
  nextTwap: "ok" | "too_small" | "unknown" | "unknown_not_received" | "hang" = "ok";
  readonly margins: Parameters<HlOrderGateway["updateIsolatedMargin"]>[0][] = [];
  nextMargin: "ok" | "insufficient" | "unknown" | "hang" = "ok";
  readonly leverages: Parameters<HlOrderGateway["updateLeverage"]>[0][] = [];
  nextLeverage: "ok" | "insufficient" | "unknown" = "ok";
  /** 该币杠杆设置（`activeAssetData`）。 */
  leverageMode: { leverage: number; marginMode: "cross" | "isolated" } = {
    leverage: 20,
    marginMode: "cross",
  };
  /** 逐仓仓位的保证金三元组（coin → marginUsed / 强平价 / rawUsd）；没登记 = 全仓。 */
  readonly isolated = new Map<string, { marginUsed: string; liq: string | null; rawUsd: string }>();
  readonly cancelled: Parameters<HlOrderGateway["cancel"]>[0][] = [];
  readonly twapCancelled: Parameters<HlOrderGateway["cancelTwap"]>[0][] = [];
  /** 下一次撤单怎么答：`ok` = 照实撤 / `unknown` = 撤了但回执丢了 / `hang` = 撤了但调用永不返回 / `rejected` = 整单被拒。 */
  nextCancel: "ok" | "unknown" | "hang" | "rejected" = "ok";
  /** 撤单生效时刻（毫秒，写进 statusTimestamp）。 */
  clockMs = Date.parse("2026-10-31T00:10:00.000Z");

  /** 挂一笔单（返回 oid）。 */
  rest(
    coin: string,
    sz: string,
    options: {
      origSz?: string;
      cloid?: string;
      side?: "buy" | "sell";
      limitPx?: string;
      orderType?: string;
      triggerPx?: string;
      reduceOnly?: boolean;
      isPositionTpsl?: boolean;
    } = {},
  ): number {
    const oid = 5000 + this.book.size;
    this.book.set(oid, {
      coin,
      side: options.side ?? "buy",
      limitPx: options.limitPx ?? "90000",
      sz,
      origSz: options.origSz ?? sz,
      status: "open",
      statusTimestamp: this.clockMs - 60_000,
      cloid: options.cloid ?? null,
      ...(options.orderType === undefined ? {} : { orderType: options.orderType }),
      ...(options.triggerPx === undefined ? {} : { triggerPx: options.triggerPx }),
      ...(options.reduceOnly === undefined ? {} : { reduceOnly: options.reduceOnly }),
      ...(options.isPositionTpsl === undefined ? {} : { isPositionTpsl: options.isPositionTpsl }),
    });
    return oid;
  }

  /** `batchModify`（实测语义）：原单不在 → 逐笔 `Cannot modify…`；`cross` = 原单撤了、新单被拒；成功 = 原单 canceled + 新 oid 挂上。 */
  async batchModify(input: Parameters<HlOrderGateway["batchModify"]>[0]): Promise<HlPlaceOutcome> {
    this.modified.push(input);
    const statuses = input.modifies.map(({ oid, order }): HlOrderStatus => {
      const original = this.book.get(oid);
      if (original === undefined || original.status !== "open")
        return { kind: "error", message: "Cannot modify canceled or filled order" };
      original.status = "canceled";
      original.statusTimestamp = this.clockMs + 10;
      if (this.nextModify === "cross")
        return {
          kind: "error",
          message:
            "Error placing new order during modify: Post only order would have immediately matched, bbo was 99999@100000.",
        };
      const next = this.rest(original.coin, order.s, {
        side: order.b ? "buy" : "sell",
        limitPx: order.p,
        cloid: order.c,
        ...("trigger" in order.t
          ? {
              orderType: original.orderType ?? "Stop Market",
              triggerPx: order.t.trigger.triggerPx,
            }
          : {}),
        reduceOnly: order.r,
        ...(original.isPositionTpsl === undefined
          ? {}
          : { isPositionTpsl: original.isPositionTpsl }),
      });
      return { kind: "resting", oid: next };
    });
    if (this.nextModify === "unknown") return { kind: "unknown" };
    if (this.nextModify === "hang") return new Promise(() => undefined);
    return { kind: "statuses", statuses };
  }

  async placePositionTpsl(
    input: Parameters<HlOrderGateway["placePositionTpsl"]>[0],
  ): Promise<HlPlaceOutcome> {
    this.positionTpsls.push(input);
    if (this.nextTpsl === "rejected")
      return {
        kind: "statuses",
        statuses: input.legs.map(() => ({
          kind: "error" as const,
          message: "Order has invalid price.",
        })),
      };
    return {
      kind: "statuses",
      statuses: input.legs.map((leg) => {
        const trigger = "trigger" in leg.type ? leg.type.trigger : null;
        const oid = this.rest("BTC", "0", {
          side: leg.isBuy ? "buy" : "sell",
          limitPx: leg.px,
          cloid: leg.cloid,
          orderType: trigger?.tpsl === "tp" ? "Take Profit Market" : "Stop Market",
          triggerPx: trigger?.triggerPx ?? "0",
          reduceOnly: true,
          isPositionTpsl: true,
        });
        this.orders.set(leg.cloid, { oid, status: "open", origSz: "0", sz: "0" });
        return { kind: "acknowledged" as const, status: "waitingForTrigger", documented: true };
      }),
    };
  }

  async trailingStop(
    input: Parameters<HlOrderGateway["trailingStop"]>[0],
  ): Promise<HlTrailingStopOutcome> {
    this.trailings.push(input);
    if (this.nextTrailing === "rejected")
      return { kind: "rejected", message: "Order has zero size." };
    const oid = this.rest("BTC", input.wire.sz, {
      side: input.wire.isBuy ? "buy" : "sell",
      orderType: "Trailing Stop Market",
      triggerPx: "0.0",
      reduceOnly: true,
    });
    this.book.get(oid)!.statusTimestamp = this.clockMs;
    return this.nextTrailing === "unknown" ? { kind: "unknown" } : { kind: "placed", oid };
  }

  async cancel(input: Parameters<HlOrderGateway["cancel"]>[0]): Promise<HlCancelOutcome> {
    this.cancelled.push(input);
    if (this.nextCancel === "rejected")
      return {
        kind: "rejected",
        message: "User or API Wallet 0x00000000000000000000000000000000000000ab does not exist.",
      };
    const statuses = input.cancels.map(({ oid }) => {
      const order = this.book.get(oid);
      if (order === undefined || order.status !== "open")
        return {
          kind: "error" as const,
          message: "Order was never placed, already canceled, or filled.",
        };
      order.status = "canceled";
      order.statusTimestamp = this.clockMs + 10;
      return { kind: "success" as const };
    });
    if (this.nextCancel === "unknown") return { kind: "unknown" };
    if (this.nextCancel === "hang") return new Promise(() => undefined);
    return { kind: "statuses", statuses };
  }

  async cancelTwap(input: Parameters<HlOrderGateway["cancelTwap"]>[0]): Promise<HlCancelOutcome> {
    this.twapCancelled.push(input);
    const latest = this.twapEvents.filter((event) => event.twapId === input.twapId).at(-1);
    if (latest === undefined || latest.status !== "activated")
      return {
        kind: "statuses",
        statuses: [
          { kind: "error", message: "TWAP was never placed, already canceled, or filled." },
        ],
      };
    this.twapEvents.push({
      ...latest,
      status: "terminated",
      time: (this.clockMs - (this.clockMs % 1000)) / 1000,
    });
    return { kind: "statuses", statuses: [{ kind: "success" }] };
  }
  async placeTwap(input: Parameters<HlOrderGateway["placeTwap"]>[0]): Promise<HlTwapOutcome> {
    this.twaps.push(input);
    if (this.nextTwap === "too_small")
      return { kind: "rejected", message: "TWAP order value too small. Min is $100." };
    if (this.nextTwap === "unknown_not_received") return { kind: "unknown" };
    const twapId = 9000 + this.twaps.length;
    this.twapEvents.push({
      time: (this.clockMs - (this.clockMs % 1000)) / 1000,
      status: "activated",
      twapId,
      coin: input.wire.asset === 0 ? "BTC" : `@${String(input.wire.asset - 10_000)}`,
      state: {
        side: input.wire.isBuy ? "buy" : "sell",
        sz: input.wire.sz,
        minutes: input.wire.minutes,
        timestamp: this.clockMs,
      },
    });
    if (this.nextTwap === "unknown") return { kind: "unknown" };
    if (this.nextTwap === "hang") return new Promise(() => undefined);
    return { kind: "running", twapId };
  }

  async updateIsolatedMargin(
    input: Parameters<HlOrderGateway["updateIsolatedMargin"]>[0],
  ): Promise<HlDefaultOutcome> {
    this.margins.push(input);
    if (this.nextMargin === "insufficient")
      return {
        kind: "rejected",
        message: "Position does not have sufficient margin for reduction.",
      };
    const position = this.isolated.get("BTC");
    if (position !== undefined) {
      const delta = new BigNumber(input.ntli).div(1_000_000);
      position.marginUsed = delta.plus(position.marginUsed).toFixed();
      position.rawUsd = delta.plus(position.rawUsd).toFixed();
    }
    if (this.nextMargin === "unknown") return { kind: "unknown" };
    if (this.nextMargin === "hang") return new Promise(() => undefined);
    return { kind: "ok" };
  }

  async updateLeverage(
    input: Parameters<HlOrderGateway["updateLeverage"]>[0],
  ): Promise<HlDefaultOutcome> {
    this.leverages.push(input);
    if (this.nextLeverage === "insufficient")
      return {
        kind: "rejected",
        message:
          "Isolated position does not have sufficient margin available to decrease leverage. To decrease leverage, add margin to the position.",
      };
    this.leverageMode = {
      leverage: input.leverage,
      marginMode: input.isCross ? "cross" : "isolated",
    };
    return this.nextLeverage === "unknown" ? { kind: "unknown" } : { kind: "ok" };
  }

  /** ETH 主 DEX perp 是否上架、mark 多少（批量下单测跨币用；缺省不上架，别的用例拿 ETH 当「未知币」）。 */
  ethListed = false;
  ethMark = "3000";
  /** 批量下单（SIGLA-2209）的提交记录。 */
  readonly batches: Parameters<HlOrderGateway["placeOrders"]>[0][] = [];
  /**
   * 下一次批量下单怎么答：逐笔脚本（`fill` / `rest` / `reject` = 逐笔 error / `lost` = 收下了但回执缺这一笔 / `missing` = 没收下且回执
   * 缺这一笔）；`action_rejected` = 整个 action 被拒、只回 1 条 error（SIGLA-2194 实测形状）；`unknown` / `hang` = 都收下了，回执丢了 /
   * 调用永不返回。
   */
  nextBatch:
    | readonly ("fill" | "rest" | "reject" | "lost" | "missing")[]
    | "action_rejected"
    | "unknown"
    | "hang" = [];

  async placeOrders(input: Parameters<HlOrderGateway["placeOrders"]>[0]): Promise<HlPlaceOutcome> {
    this.batches.push(input);
    const accept = (index: number, status: string, sz: string) => {
      const order = input.orders[index]!;
      const oid = 2000 + this.batches.length * 10 + index;
      this.orders.set(order.cloid, { oid, status, origSz: order.leg.sz, sz });
      return oid;
    };
    const script = this.nextBatch;
    if (script === "action_rejected")
      return {
        kind: "statuses",
        statuses: [{ kind: "error", message: "Order action has different asset classes." }],
      };
    if (script === "unknown" || script === "hang") {
      input.orders.forEach((order, index) => accept(index, "open", order.leg.sz));
      return script === "unknown" ? { kind: "unknown" } : new Promise(() => undefined);
    }
    const statuses: HlOrderStatus[] = input.orders.map((order, index) => {
      switch (script[index] ?? "rest") {
        case "fill": {
          const oid = accept(index, "filled", "0");
          return { kind: "filled", oid, totalSz: order.leg.sz, avgPx: order.leg.px };
        }
        case "rest":
          return { kind: "resting", oid: accept(index, "open", order.leg.sz) };
        case "reject":
          return {
            kind: "error",
            message:
              "Post only order would have immediately matched, bbo was 99990@100010. asset=0",
          };
        case "lost":
          accept(index, "open", order.leg.sz);
          return { kind: "empty" };
        case "missing":
          return { kind: "empty" };
      }
    });
    return { kind: "statuses", statuses };
  }

  /** 下一次提交怎么答：`hang` = HL 收下了但调用永不返回（进程被驱逐）。 */
  next: "fill" | "rest" | "insufficient_margin" | "unknown" | "hang" | "unknown_not_received" =
    "fill";

  async place(input: Parameters<HlOrderGateway["place"]>[0]): Promise<HlPlaceOutcome> {
    this.placed.push(input);
    const leg = input.wire.legs[0]!;
    const oid = 1000 + this.placed.length;
    const accept = (status: string, sz: string) =>
      this.orders.set(input.cloid, { oid, status, origSz: leg.sz, sz });
    switch (this.next) {
      case "fill":
        accept("filled", "0");
        return statuses({ kind: "filled", oid, totalSz: leg.sz, avgPx: "100120" });
      case "rest":
        accept("open", leg.sz);
        return statuses({ kind: "resting", oid });
      case "insufficient_margin":
        return statuses({ kind: "error", message: "Insufficient margin to place order. asset=0" });
      case "unknown":
        accept("open", leg.sz);
        return { kind: "unknown" };
      case "unknown_not_received":
        return { kind: "unknown" };
      case "hang":
        accept("open", leg.sz);
        return new Promise(() => undefined);
    }
  }

  readers(): HlReaders {
    const market = (): PerpOrderMarket => ({
      coin: "BTC",
      assetIndex: 0,
      szDecimals: 5,
      maxLeverage: 40,
      onlyIsolated: false,
      isDelisted: false,
      markPx: this.mark,
      midPx: this.mark,
    });
    const status = async (_user: Address, id: number | string) => {
      if (typeof id === "number") {
        const resting = this.book.get(id);
        return resting === undefined
          ? null
          : {
              order: { oid: id, origSz: resting.origSz, sz: resting.sz },
              status: resting.status,
              statusTimestamp: resting.statusTimestamp,
            };
      }
      const order = this.orders.get(String(id));
      if (order === undefined) return null;
      const resting = this.book.get(order.oid);
      return {
        order: { oid: order.oid, origSz: order.origSz, sz: order.sz },
        status: resting?.status ?? order.status,
        statusTimestamp: resting?.statusTimestamp ?? this.clockMs,
      };
    };
    const openOrders = () =>
      [...this.book.entries()]
        .filter(([, order]) => order.status === "open")
        .map(([oid, order]) => ({
          oid,
          cloid: order.cloid ?? undefined,
          coin: order.coin,
          side: order.side,
          limitPx: order.limitPx,
          sz: order.sz,
          origSz: order.origSz,
          timestamp: order.statusTimestamp,
          reduceOnly: order.reduceOnly ?? false,
          orderType: order.orderType ?? "Limit",
          triggerCondition: order.orderType === undefined ? "N/A" : "Price below",
          triggerPx: order.triggerPx ?? "0.0",
          tif: order.orderType === undefined ? "Gtc" : null,
          isPositionTpsl: order.isPositionTpsl ?? false,
        }));
    return {
      perpOrderMarkets: async () => {
        this.markReads += 1;
        this.onMarkRead(this.markReads);
        const next = this.marks.shift();
        if (next !== undefined) this.mark = next;
        return new Map([
          ["BTC", market()],
          ...(this.ethListed
            ? [
                [
                  "ETH",
                  {
                    ...market(),
                    coin: "ETH",
                    assetIndex: 1,
                    szDecimals: 4,
                    markPx: this.ethMark,
                    midPx: this.ethMark,
                  },
                ] as const,
              ]
            : []),
        ]);
      },
      spotMarkets: async () => [],
      /** 盘口：`book` 给了就按它答（改单判越价），否则读不到（退回按 mark）。 */
      perpBook: async () => this.book1,
      spotBook: async () => undefined,
      tradeCapacity: async () => ({
        tradingMode: { ...this.leverageMode },
        maxSizeFor: () => new BigNumber("0.004"),
      }),
      perpOrderStatus: status,
      spotOrderStatus: async () => null,
      perpOpenOrders: async () => openOrders(),
      spotOpenOrders: async () => [],
      perpTwapHistory: async () =>
        this.twapEvents.map((event) => ({
          time: event.time,
          status: event.status,
          twapId: event.twapId,
          state: {
            coin: event.coin,
            side: event.state?.side ?? "buy",
            sz: event.state?.sz ?? "0.01",
            minutes: event.state?.minutes ?? 30,
            randomize: false,
            reduceOnly: false,
            timestamp: event.state?.timestamp ?? 1,
          },
        })),
      spotTwapHistory: async () => [],
      perpTwapSliceFills: async () => [],
      spotTwapSliceFills: async () => [],
      mainDexAccount: async () => ({
        summary: {
          findPosition: (coin: string) => {
            const signed = this.positions.get(coin);
            if (signed === undefined) return undefined;
            const size = new BigNumber(signed);
            const isolated = this.isolated.get(coin);
            return {
              coin,
              isFlat: size.isZero(),
              isLong: size.gt(0),
              signedSize: size,
              absSize: size.abs(),
              exitSide: size.gt(0) ? "sell" : "buy",
              entryPrice: new BigNumber("100000"),
              marginMode: isolated === undefined ? "cross" : "isolated",
              marginUsed: new BigNumber(isolated?.marginUsed ?? "0"),
              liquidationPrice: isolated?.liq == null ? null : new BigNumber(isolated.liq),
              isolatedRawUsd: isolated === undefined ? null : new BigNumber(isolated.rawUsd),
            };
          },
        },
        risk: {},
      }),
      portfolioHistory: async () => {
        this.portfolioReads += 1;
        if (this.dayPnl === null) throw new Error("rate limited");
        return [
          {
            range: "day",
            accountValueHistory: [
              { timestamp: 1, value: "1000" },
              { timestamp: 2, value: "1000" },
            ],
            pnlHistory: [
              { timestamp: 1, value: "0" },
              { timestamp: 2, value: this.dayPnl },
            ],
            volumeUsdc: "0",
          },
        ];
      },
    } as unknown as HlReaders;
  }
}

export function statuses(status: HlOrderStatus): HlPlaceOutcome {
  return { kind: "statuses", statuses: [status] };
}
/* eslint-enable @typescript-eslint/require-await -- 与文件头的 disable 成对。 */
