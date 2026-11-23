import { z } from "zod";

import {
  createInfoClientOver,
  isCloid,
  isValidAddress,
  NetworkConfig,
  safeBN,
} from "@sigla/shared-kernel/server";
import {
  availableLiveUsdc,
  infoRequestWeight,
  LiveAccountReadBusyError,
  WEIGHT_WINDOW_MS,
  type BudgetDecision,
  type LiveAccountReader,
} from "@sigla/strategy/server";

import { meteredInfoTransport, upstreamStatus } from "./hlInfo";
import type { HlUpstreamRequest } from "./metrics";

const decimal = z.string().regex(/^-?\d+(?:\.\d+)?$/);
const clearinghouse = z.object({
  assetPositions: z.array(
    z.object({
      position: z.object({ coin: z.string(), szi: decimal, entryPx: decimal.optional() }),
    }),
  ),
  withdrawable: decimal,
});
const spot = z.object({
  balances: z.array(
    z.object({ coin: z.string(), token: z.number().optional(), total: decimal, hold: decimal }),
  ),
  tokenToAvailableAfterMaintenance: z.array(z.tuple([z.number(), decimal])).optional(),
});
const id = z.number().int().nonnegative();
const orders = z.array(z.object({ coin: z.string(), oid: id }));
// fee 是总手续费、已含 builderFee；builderFee 为 0 时不出现；负 fee = 返佣。
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-a-users-fills-by-time
const fills = z.array(
  z.object({
    coin: z.string(),
    px: decimal,
    sz: decimal,
    side: z.enum(["B", "A"]),
    time: id,
    oid: id,
    tid: id,
    fee: decimal,
    builderFee: decimal.optional(),
    startPosition: decimal.optional(),
    // 强平单的成交才有。info 文档的成交示例里没写这个字段，WebSocket 文档的 WsFill 写了
    //（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions 的 FillLiquidation）；
    // mainnet 实测 userFillsByTime 也带，对手方的成交同样带、写的是被强平的那个人（spike FINDINGS §9）。只认 liquidatedUser。
    liquidation: z.object({ liquidatedUser: z.string().optional() }).optional(),
  }),
);
// usdc 负 = 付出。https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-a-users-funding-history-or-non-funding-ledger-updates
const fundings = z.array(
  z.object({
    time: id,
    delta: z.object({ type: z.literal("funding"), coin: z.string(), usdc: decimal, szi: decimal }),
  }),
);
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint（frontendOpenOrders）；
// orderType 不收窄成枚举：testnet 实测还有 SDK 类型里没有的 "Trailing Stop Market"（spike FINDINGS §1.1）。
const frontendOrders = z.array(
  z.object({
    coin: z.string(),
    oid: id,
    isPositionTpsl: z.boolean(),
    orderType: z.string(),
    triggerPx: decimal,
  }),
);
// 按 oid 或 cloid 查单子：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint 的
// Query order status by oid or cloid；HL 不认识时回 `unknownOid`。状态值很多（各种 …Rejected / …Canceled），照抄不收窄。
const orderStatusWire = z.union([
  z.object({ status: z.literal("unknownOid") }),
  z.object({
    status: z.literal("order"),
    order: z.object({ order: z.object({ oid: id, sz: decimal.optional() }), status: z.string() }),
  }),
]);
const SIDE = { B: "buy", A: "sell" } as const;
const TPSL_ROLE = new Map<string, "tp" | "sl">([
  ["Take Profit Market", "tp"],
  ["Take Profit Limit", "tp"],
  ["Stop Market", "sl"],
  ["Stop Limit", "sl"],
]);

/**
 * 按时间区间的 info 每页最多 500 条（userFillsByTime 自己写 2000，按小的判满页）：
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#pagination
 */
const TIME_RANGE_PAGE_MIN_CAP = 500;

/**
 * 从 `startTime`（含）翻到底：满页就以本页最后一条的 time 为下一页 startTime（官方翻页法），边界同一毫秒的条目会重复返回，
 * 按 `key` 去重；不满页或整页都见过就停（同一毫秒超过一页时也不会死循环）。
 */
async function readAllSince<T extends { readonly time: number }>(
  startTime: number,
  page: (startTime: number) => Promise<readonly T[]>,
  key: (item: T) => string | number,
): Promise<T[]> {
  const seen = new Set<string | number>();
  const all: T[] = [];
  for (let from = startTime; ;) {
    const items = await page(from);
    let fresh = 0;
    for (const item of items) {
      if (seen.has(key(item))) continue;
      seen.add(key(item));
      all.push(item);
      fresh += 1;
    }
    const last = items.at(-1);
    if (last === undefined || items.length < TIME_RANGE_PAGE_MIN_CAP || fresh === 0) return all;
    from = last.time;
  }
}

function userOf(masterAddress: string) {
  if (!isValidAddress(masterAddress)) throw new Error("invalid master address");
  return masterAddress;
}

/** SDK 出口的最小读面，测试替身仍经过 wire 校验。 */
export interface LiveAccountInfo {
  userAbstraction(args: { user: `0x${string}` }): Promise<unknown>;
  clearinghouseState(args: { user: `0x${string}` }): Promise<unknown>;
  spotClearinghouseState(args: { user: `0x${string}` }): Promise<unknown>;
  openOrders(args: { user: `0x${string}` }): Promise<unknown>;
  userFillsByTime(args: { user: `0x${string}`; startTime: number }): Promise<unknown>;
  userFunding(args: { user: `0x${string}`; startTime: number }): Promise<unknown>;
  frontendOpenOrders(args: { user: `0x${string}` }): Promise<unknown>;
  orderStatus(args: { user: `0x${string}`; oid: `0x${string}` }): Promise<unknown>;
}

export function liveAccountReaderOver(info: LiveAccountInfo): LiveAccountReader {
  /**
   * 该币在账户上的仓位（`clearinghouseState`，权重 2）；空仓为 null（HL 平仓后可能留一条 szi 为 0 的项）。
   * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-users-perpetuals-account-summary
   */
  async function openPositionOf(masterAddress: string, coin: string) {
    const state = clearinghouse.parse(
      await info.clearinghouseState({ user: userOf(masterAddress) }),
    );
    const position = state.assetPositions.find((item) => item.position.coin === coin)?.position;
    return position === undefined || safeBN(position.szi).isZero() ? null : position;
  }
  return {
    async read(masterAddress, coin) {
      const args = { user: userOf(masterAddress) };
      const mode = z
        .enum(["default", "disabled", "unifiedAccount", "portfolioMargin", "dexAbstraction"])
        .parse(await info.userAbstraction(args));
      // M2 只支持 standard / unified；其他模式不能猜保证金可用量。
      if (mode === "portfolioMargin" || mode === "dexAbstraction")
        throw new Error("unsupported account abstraction");
      const state = clearinghouse.parse(await info.clearinghouseState(args));
      const open = orders.parse(await info.openOrders(args));
      let availableUsdc = availableLiveUsdc(state.withdrawable, "0", null);
      if (mode === "unifiedAccount") {
        // unified 的余额与占用以 spot 为准：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/account-abstraction-modes
        const balances = spot.parse(await info.spotClearinghouseState(args));
        const usdc = balances.balances.find(
          (balance) => balance.coin === "USDC" && balance.token === 0,
        );
        const maintenance = balances.tokenToAvailableAfterMaintenance?.find(
          ([token]) => token === 0,
        )?.[1];
        availableUsdc = availableLiveUsdc(
          usdc?.total ?? "0",
          usdc?.hold ?? "0",
          maintenance ?? null,
        );
      }
      return {
        positions: state.assetPositions
          .filter(({ position }) => position.coin === coin && !safeBN(position.szi).isZero())
          .map(({ position }) => ({ size: position.szi })),
        openOrders: open.filter((order) => order.coin === coin).map(({ oid }) => ({ oid })),
        availableUsdc,
      };
    },
    async positionSize(masterAddress, coin) {
      return (await openPositionOf(masterAddress, coin))?.szi ?? "0";
    },
    async openPosition(masterAddress, coin) {
      const position = await openPositionOf(masterAddress, coin);
      if (position === null) return { size: "0", entryPrice: null };
      // 有仓位的 assetPositions 项都带 entryPx（perpetuals 文档的 clearinghouseState 示例）；缺了是 wire 变了，不能猜
      if (position.entryPx === undefined) throw new Error("open position without entryPx");
      return { size: position.szi, entryPrice: position.entryPx };
    },
    async fills(masterAddress, startTime) {
      const user = userOf(masterAddress);
      const all = await readAllSince(
        startTime,
        async (from) => fills.parse(await info.userFillsByTime({ user, startTime: from })),
        (fill) => fill.tid,
      );
      return all.map((fill) => ({
        tid: fill.tid,
        oid: fill.oid,
        coin: fill.coin,
        px: fill.px,
        sz: fill.sz,
        side: SIDE[fill.side],
        ...(fill.startPosition === undefined ? {} : { startPosition: fill.startPosition }),
        time: fill.time,
        fee: fill.fee,
        builderFee: fill.builderFee ?? "0",
        ...(fill.liquidation?.liquidatedUser === undefined
          ? {}
          : { liquidatedUser: fill.liquidation.liquidatedUser }),
      }));
    },
    async funding(masterAddress, startTime) {
      const user = userOf(masterAddress);
      const all = await readAllSince(
        startTime,
        async (from) => fundings.parse(await info.userFunding({ user, startTime: from })),
        // 每个币每个整点结算一次。
        ({ time, delta }) => `${time}:${delta.coin}`,
      );
      return all.map(({ time, delta }) => ({
        time,
        coin: delta.coin,
        usdc: delta.usdc,
        szi: delta.szi,
      }));
    },
    async orderStatus(masterAddress, cloid) {
      if (!isCloid(cloid)) throw new Error("invalid cloid");
      const wire = orderStatusWire.parse(
        await info.orderStatus({ user: userOf(masterAddress), oid: cloid }),
      );
      return wire.status === "unknownOid"
        ? null
        : {
            oid: wire.order.order.oid,
            status: wire.order.status,
            ...(wire.order.order.sz === undefined ? {} : { remainingSize: wire.order.order.sz }),
          };
    },
    async triggerOrders(masterAddress, coin) {
      const open = frontendOrders.parse(
        await info.frontendOpenOrders({ user: userOf(masterAddress) }),
      );
      return open.flatMap((order) => {
        const role =
          order.coin === coin && order.isPositionTpsl ? TPSL_ROLE.get(order.orderType) : undefined;
        return role === undefined ? [] : [{ oid: order.oid, role, triggerPx: order.triggerPx }];
      });
    },
  };
}

/** 账户网络随部署 Worker 环境；行情归档另用 mainnet，与此无关。 */
export interface LiveAccountReadBudget {
  reserve(
    weight: number,
  ): Promise<{ readonly ok: true; readonly id: number } | Extract<BudgetDecision, { ok: false }>>;
  settle(id: number, weight: number): Promise<void>;
  recordExtra(weight: number): Promise<void>;
}

// 读账户模式之前先按 unified 预留，standard 在同一条账上退回没有发出的 spot 请求。
const PREFLIGHT_WEIGHT = [
  "userAbstraction",
  "clearinghouseState",
  "openOrders",
  "spotClearinghouseState",
].reduce((weight, type) => weight + infoRequestWeight(type, 0), 0);

export function createLiveAccountReader(
  environment: string,
  onRequest: (request: HlUpstreamRequest) => void,
  budget: LiveAccountReadBudget,
): LiveAccountReader {
  const network = new NetworkConfig(null);
  network.lockNetwork(environment === "production" ? "mainnet" : "testnet");
  async function reserve(weight: number): Promise<number> {
    const decision = await budget.reserve(weight);
    if (!decision.ok)
      throw new LiveAccountReadBusyError(
        Math.max(1, Math.ceil((decision.retryAt - Date.now()) / 1_000)),
      );
    return decision.id;
  }

  const readerOver = (debit: (weight: number) => void | Promise<number>) =>
    liveAccountReaderOver(
      createInfoClientOver(network, (inner) => {
        const metered = meteredInfoTransport(inner, onRequest);
        return {
          isTestnet: inner.isTestnet,
          async request<T>(endpoint: "info", payload: unknown, signal?: AbortSignal): Promise<T> {
            const type = z.object({ type: z.string() }).parse(payload).type;
            const base = infoRequestWeight(type, 0);
            await debit(base);
            const response = await metered
              .request<T>(endpoint, payload, signal)
              .catch((error: unknown) => {
                if (upstreamStatus(error) === 429)
                  throw new LiveAccountReadBusyError(WEIGHT_WINDOW_MS / 1_000);
                throw error;
              });
            // 成交 / 资金费的附加权重在响应后才知道，该花销已经发生。
            const extra =
              infoRequestWeight(type, Array.isArray(response) ? response.length : 0) - base;
            if (extra > 0) await budget.recordExtra(extra);
            return response;
          },
        };
      }),
    );
  return {
    ...readerOver(reserve),
    async read(masterAddress, coin) {
      userOf(masterAddress);
      const id = await reserve(PREFLIGHT_WEIGHT);
      let spent = 0;
      try {
        return await readerOver((weight) => {
          spent += weight;
        }).read(masterAddress, coin);
      } finally {
        if (spent < PREFLIGHT_WEIGHT) await budget.settle(id, spent);
      }
    },
  };
}
