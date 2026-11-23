// HL `/info` 预录替身的订单 / TWAP 部分（SIGLA-1823，`hl__get_orders` / `hl__get_trade_history`）：`historicalOrders` /
// `orderStatus` / `twapHistory` / `userTwapSliceFills`。形状取自 testnet 实录（2026-10-30）；挂单与普通成交仍在
// `fakeHyperliquid.ts`（两个 tool 共用）。
import { FAKE_HL_NOW, FAKE_HL_USER, fill } from "./fakeHyperliquidBase";

const HOUR = 3_600_000;

/** 订单快照（`historicalOrders` / `orderStatus` 的 `order`，与 frontendOpenOrders 同形）。 */
function orderSnapshot(coin: string, oid: number, side: "B" | "A", sz: string, time: number) {
  return {
    coin,
    side,
    limitPx: "2400.0",
    sz,
    oid,
    timestamp: time,
    triggerCondition: "N/A",
    isTrigger: false,
    triggerPx: "0.0",
    children: [],
    isPositionTpsl: false,
    reduceOnly: false,
    orderType: "Limit",
    origSz: "0.5",
    tif: "Gtc",
    cloid: null,
  };
}

/** 每个状态事件一条（同一 oid 可多条），新在前；混着主 DEX / spot / HIP-3。 */
const HISTORICAL_ORDERS = [
  {
    order: orderSnapshot("xyz:NVDA", 4102, "B", "0.0", FAKE_HL_NOW - 7 * HOUR),
    status: "canceled",
    statusTimestamp: FAKE_HL_NOW - HOUR,
  },
  {
    order: orderSnapshot("@107", 4101, "B", "1.0", FAKE_HL_NOW - 4 * HOUR),
    status: "canceled",
    statusTimestamp: FAKE_HL_NOW - 3 * HOUR,
  },
  {
    order: orderSnapshot("ETH", 4100, "A", "0.0", FAKE_HL_NOW - 6 * HOUR),
    status: "filled",
    statusTimestamp: FAKE_HL_NOW - 5 * HOUR,
  },
  {
    order: orderSnapshot("ETH", 4100, "A", "0.5", FAKE_HL_NOW - 6 * HOUR),
    status: "open",
    statusTimestamp: FAKE_HL_NOW - 6 * HOUR,
  },
];

/** `orderStatus` 单查命中（BTC 挂单 4211，带 cloid）；未命中用例由测试覆写成 `{ status: "unknownOid" }`。 */
const ORDER_STATUS = {
  status: "order",
  order: {
    order: {
      ...orderSnapshot("BTC", 4211, "A", "0.00085", FAKE_HL_NOW - 5 * HOUR),
      limitPx: "90000.0",
      origSz: "0.00085",
      cloid: "0x8f3a5c0e2b7d4a1f9e6c3b0a5d2f4211",
    },
    status: "open",
    statusTimestamp: FAKE_HL_NOW - 5 * HOUR,
  },
};

function twapState(coin: string, sz: string, minutes: number, timestamp: number) {
  return {
    coin,
    user: FAKE_HL_USER,
    side: "B",
    sz,
    executedSz: "0.0",
    executedNtl: "0.0",
    minutes,
    reduceOnly: false,
    randomize: false,
    timestamp,
    trigger: null,
    stopPx: null,
  };
}

const MINUTE = 60_000;
/** ms → 秒（整除；时间戳不是金融值）。 */
const seconds = (time: number) => (time - (time % 1000)) / 1000;

/**
 * `twapHistory`（新在前，`time` 是秒）：状态快照是创建时那一刻（executedSz 恒 0，testnet 2026-10-30 实测），运行中 =
 * 该 twapId 最新事件仍是 activated。70（BTC）/ 72（@107）在跑；71（ETH）激活后已终止。
 */
const TWAP_HISTORY = [
  {
    time: seconds(FAKE_HL_NOW - 10 * MINUTE),
    state: twapState("BTC", "0.01", 30, FAKE_HL_NOW - 10 * MINUTE),
    status: { status: "activated" },
    twapId: 70,
  },
  {
    time: seconds(FAKE_HL_NOW - 29 * HOUR),
    state: twapState("ETH", "0.1", 60, FAKE_HL_NOW - 31 * HOUR),
    status: { status: "terminated" },
    twapId: 71,
  },
  {
    time: seconds(FAKE_HL_NOW - 31 * HOUR),
    state: twapState("ETH", "0.1", 60, FAKE_HL_NOW - 31 * HOUR),
    status: { status: "activated" },
    twapId: 71,
  },
  {
    time: seconds(FAKE_HL_NOW - 90 * MINUTE),
    state: twapState("@107", "1.0", 120, FAKE_HL_NOW - 90 * MINUTE),
    status: { status: "activated" },
    twapId: 72,
  },
];

function twapSlice(
  twapId: number,
  coin: string,
  px: string,
  sz: string,
  fee: string,
  feeToken: string,
  tid: number,
  time: number,
) {
  return {
    fill: {
      ...fill(coin, "B", px, sz, fee, "0.0", tid, time),
      // TWAP 子单的 hash 是全 0 占位（info endpoint「Retrieve a user's TWAP slice fills」示例注释）。
      hash: "0x0000000000000000000000000000000000000000000000000000000000000000",
      feeToken,
    },
    twapId,
  };
}

/** `userTwapSliceFills`：这些成交**不在** userFillsByTime 里（testnet 实测），复盘要另读合并。 */
const USER_TWAP_SLICE_FILLS = [
  twapSlice(70, "BTC", "81000.0", "0.001", "0.03", "USDC", 9101, FAKE_HL_NOW - 5 * MINUTE),
  twapSlice(70, "BTC", "81200.0", "0.001", "0.03", "USDC", 9102, FAKE_HL_NOW - 2 * MINUTE),
  twapSlice(71, "ETH", "2400.0", "0.1", "0.1", "USDC", 9103, FAKE_HL_NOW - 30 * HOUR),
  twapSlice(72, "@107", "40.2", "0.5", "0.005", "HYPE", 9104, FAKE_HL_NOW - HOUR),
];

/** 按 `/info` 的 `type` 回的预录响应（由 `fakeHyperliquid.ts` 并进 `RECORDED_HL_INFO`）。 */
export const RECORDED_HL_ACTIVITY_INFO: Readonly<Record<string, unknown>> = {
  historicalOrders: HISTORICAL_ORDERS,
  orderStatus: ORDER_STATUS,
  twapHistory: TWAP_HISTORY,
  userTwapSliceFills: USER_TWAP_SLICE_FILLS,
};
