import BigNumber from "bignumber.js";

import { load, recordedKlineClockMs, type WsFrame } from "../../mocks/recordings";

export interface L2FixtureLevel {
  readonly px: string;
  readonly sz: string;
  readonly n: number;
}

export interface L2FixtureBook {
  readonly coin: string;
  readonly time: number;
  readonly levels: readonly [readonly L2FixtureLevel[], readonly L2FixtureLevel[]];
}

interface L2Recording extends WsFrame {
  readonly channel: "l2Book";
  readonly data: L2FixtureBook;
}

function isL2Recording(value: unknown): value is L2Recording {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<L2Recording>;
  return (
    candidate.channel === "l2Book" &&
    candidate.data?.coin === "BTC" &&
    Array.isArray(candidate.data.levels?.[0]) &&
    Array.isArray(candidate.data.levels?.[1])
  );
}

export function loadOrderBookFixture(): L2FixtureBook {
  const recording = load<unknown>("ws-l2Book-BTC.json");
  if (!isL2Recording(recording)) {
    throw new Error("FIXTURE_GAP: ws-l2Book-BTC.json 缺少 BTC 双侧盘口");
  }
  // 官方壳会丢弃明显过期的 L2 snapshot；统一到本套差分冻结时钟。
  return { ...recording.data, time: recordedKlineClockMs() };
}

export function buildUpdatedOrderBookFixture(book: L2FixtureBook): L2FixtureBook {
  const bids = book.levels[0].map((level, index) =>
    index === 0 ? { ...level, sz: new BigNumber(level.sz).plus("0.00123").toFixed() } : level,
  );
  const asks = book.levels[1].map((level, index) =>
    index === 0 ? { ...level, sz: new BigNumber(level.sz).plus("0.00234").toFixed() } : level,
  );
  return {
    ...book,
    time: book.time + 1_000,
    levels: [bids, asks],
  };
}

export function toSiglaL2Frame(book: L2FixtureBook): WsFrame {
  return { channel: "l2", data: { s: book } };
}

/** 保持真实u的price-key upsert合同；数量变化经增量触发实际视图更新。 */
export function toSiglaL2UpdateFrame(book: L2FixtureBook): WsFrame {
  return {
    channel: "l2",
    data: {
      u: {
        c: book.coin,
        t: book.time,
        l: book.levels.map((side) => side.map(({ px, sz }) => ({ p: px, s: sz }))),
        r: [[], []],
      },
    },
  };
}

export function toHyperliquidL2Frame(book: L2FixtureBook): WsFrame {
  // 官方壳在 Web Worker 内按真实墙钟丢弃陈旧盘口；价格/数量冻结，传输时间戳保持新鲜。
  return { channel: "l2", data: { s: { ...book, time: Date.now() } } };
}

/** 官方壳在 full snapshot 后由增量 tick 触发视图提交；形状来自真实 testnet `l2.data.u`。 */
export function toHyperliquidL2HeartbeatFrame(book: L2FixtureBook): WsFrame {
  return {
    channel: "l2",
    data: {
      u: {
        c: book.coin,
        t: Date.now(),
        l: [[], []],
        r: [[], []],
      },
    },
  };
}
