// @vitest-environment jsdom
/**
 * usePredictionOrderBook + book feed `open()` —— 本票唯一新 seam（ADR-0051 集成层）。
 *
 * 真 feed + 真 transport + 真 domain 投影；只把**两个外部源**换成可编程替身：fake socket（WS）+ stub
 * `fetchBook`（REST）。测的是「所有有风险的接合」——再往上是 JSX（只能 e2e），再往下已被单测覆盖
 * （domain 投影 / ACL 归一 / transport refcount 均在 `3ade1a1f`），故内核已锁死的语义此处不重复测。
 *
 * fixture 一律用**实测真数据**（World Cup / Spain 那本的真实档位序、真实抓到的帧）——编造 fixture 正是
 * 本域出过事的地方：旧单测照错误文档编 fixture、与实现共享同一错误前提而恒绿，掩护线上 bug 数月。
 */
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { OrderBookSummaryDto } from "../../../infrastructure/clob/bookDto";
import { BookNotFoundError } from "../../../infrastructure/clob/fetchBook";
import { mapBook, type MappedBook } from "../../../infrastructure/clob/mapBook";
import type { MarketTradeObservation } from "../../../infrastructure/data-api/fetchMarketTrades";
import { CommentTransport } from "../../../infrastructure/realtime/CommentTransport";
import { CryptoPriceTransport } from "../../../infrastructure/realtime/CryptoPriceTransport";
import { EventTradeTransport } from "../../../infrastructure/realtime/EventTradeTransport";
import type {
  PolymarketSocket,
  PolymarketSocketFactory,
} from "../../../infrastructure/realtime/polymarketSocket";
import { PolymarketTransport } from "../../../infrastructure/realtime/PolymarketTransport";
import {
  createPredictionRuntime,
  PUBLISH_INTERVAL_MS,
  type PredictionRuntime,
} from "../../runtime/predictionRuntime";
import { PredictionRuntimeProvider } from "../../runtime/PredictionRuntimeProvider";
import { usePredictionOrderBook } from "./usePredictionOrderBook";

/** 可编程 fake socket（对照 PolymarketTransport.integration.test 里的同名替身）。 */
class FakeMarketSocket implements PolymarketSocket {
  readonly sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((data: string) => void) | null = null;
  onclose: (() => void) | null = null;

  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.onclose?.();
  }
  open(): void {
    this.onopen?.();
  }
  emit(data: unknown): void {
    this.onmessage?.(typeof data === "string" ? data : JSON.stringify(data));
  }
}

/**
 * Spain（World Cup）的真实 `/book` 响应，2026-07-16 实测抓取。
 * ⚠️ **线上原始序：bids 价升 / asks 价降——最优价在末档**（官方文档写反了，ADR-0065 Addendum 4）。
 * 别照文档「修正」这个 fixture：它是实测证据的载体，不是可推导的构造。
 */
const SPAIN_TOKEN = "4394372887385518214471608448209527405727552777602031099972143344338178308080";
const ARGENTINA_TOKEN =
  "1112176990068788906203352745519085647468541560045631918354652133395163025455";

const spainRestBook: OrderBookSummaryDto = {
  asset_id: SPAIN_TOKEN,
  timestamp: "1784217422077",
  hash: "ea5c37fdbafe134aa4134ae8637d61dd7c376637",
  tick_size: "0.001",
  last_trade_price: "0.581",
  bids: [
    { price: "0.001", size: "4336085.72" }, // 灰尘档（原始序首档 = 最差价）
    { price: "0.580", size: "1105377.81" },
    { price: "0.581", size: "126756.38" }, // 原始序末档 = 最优买
  ],
  asks: [
    { price: "0.999", size: "8407258.52" }, // 天价档
    { price: "0.583", size: "31828.37" },
    { price: "0.582", size: "20228.44" }, // 原始序末档 = 最优卖
  ],
};

/** WS `price_change` 真实帧形状：**market 级**——一帧可同时携带两侧 token 的变更（实测坐实）。 */
const priceChangeFrame = (
  timestamp: string,
  changes: ReadonlyArray<{ asset_id: string; price: string; size: string; side: "BUY" | "SELL" }>,
) => [{ event_type: "price_change", timestamp, price_changes: changes }];

/** WS `book` 全量帧 ≡ REST `/book` 的同一 payload 形状（实测同刻 hash/timestamp 完全相同）。 */
const bookFrame = <T extends object>(book: T) => [{ event_type: "book", ...book }];

/** WS `last_trade_price` 真实帧形状（findings/04 §2.3 抓到的 Spain 成交）。 */
const tradeFrame = (assetId: string, price: string, timestamp: string) => [
  {
    event_type: "last_trade_price",
    asset_id: assetId,
    market: "0xcond",
    price,
    size: "162.452829",
    side: "BUY",
    fee_rate_bps: "0",
    timestamp,
  },
];

let runtime: PredictionRuntime;
let sockets: FakeMarketSocket[] = [];
let fetchBookStub: (tokenId: string) => Promise<MappedBook>;

/**
 * `/trades` 冷启动种子的第三个外部源（前两个：fake socket + stub fetchBook）。
 * 顶在 ACL 出口而非 `fetch` 上——mapper 的归一（秒→毫秒）自有单测覆盖，此处测的是接合。
 */
let fetchTradesStub: () => Promise<readonly MarketTradeObservation[]>;
vi.mock("../../../infrastructure/data-api/fetchMarketTrades", () => ({
  fetchMarketTrades: () => fetchTradesStub(),
}));

/** 建 runtime：真 transport（fake socket）+ 可控 REST。socket 立刻 open，模拟已连上的常态。 */
function makeRuntime(): void {
  sockets = [];
  const createSocket: PolymarketSocketFactory = () => {
    const socket = new FakeMarketSocket();
    sockets.push(socket);
    // 同步 open：真实里是异步，但本 seam 测的是帧→ladder 的接合，不是连接时序（那归 transport 集成测）。
    queueMicrotask(() => socket.open());
    return socket;
  };
  runtime = createPredictionRuntime({
    transport: new PolymarketTransport({ createSocket }),
    cryptoPriceTransport: new CryptoPriceTransport({ createSocket }),
    commentTransport: new CommentTransport({ createSocket }),
    eventTradeTransport: new EventTradeTransport({ createSocket }),
    fetchBook: (tokenId) => fetchBookStub(tokenId),
    // 本套测试不碰账户面；reader 只为把 runtime 装起来（账户接合归 usePredictionAccount.integration.test）。
    chainReader: {
      areDeployed: () => Promise.reject(new Error("本套测试不读链")),
      readPusdBalances: () => Promise.reject(new Error("本套测试不读链")),
      hasMissingTradingApprovals: () => Promise.reject(new Error("本套测试不读链")),
    },
  });
}

/** 把一帧推给全部 socket（transport 单条 socket 承载全部 token）。**只送达，不发布**。 */
function emit(payload: unknown): void {
  act(() => {
    for (const socket of sockets) socket.emit(payload);
  });
}

/**
 * rAF 桩：**按 id 存多路**回调，不是单槽。
 *
 * 本 seam 同时有三个合帧器在跑（ladder + 两侧成交），单槽桩会让后排的那个把前一个覆盖掉、
 * 前一个永远等不到帧 —— 那是测试装置自造的丢帧，不是被测语义。
 */
const pendingFrames = new Map<number, FrameRequestCallback>();
let nextFrameId = 1;
/** 虚拟帧时刻（合帧器的节流时基就是 rAF 回调的入参）。 */
let frameNow = 0;

/**
 * 驱动到「该发布的都发布了」：每轮把时钟推过一个节流窗口再跑挂起的帧。
 *
 * 发布已按 {@link PUBLISH_INTERVAL_MS} 合并 ⇒ **喂一帧不再等于同步可读**，断言前必须显式驱动。
 */
function flushPublish(): void {
  act(() => {
    for (let round = 0; round < 5 && pendingFrames.size > 0; round += 1) {
      frameNow += PUBLISH_INTERVAL_MS * 2;
      const due = [...pendingFrames.values()];
      pendingFrames.clear();
      for (const cb of due) cb(frameNow);
    }
  });
}

/** 送达一帧并驱动发布（常态断言用）。要测「窗口内多帧只发一次」的用例请直接用 `emit` + `flushPublish`。 */
function emitAndPublish(payload: unknown): void {
  emit(payload);
  flushPublish();
}

/** 等到断言成立：每次重试前先驱动一次发布（waitFor 自己不会推帧）。 */
async function waitForPublished(assert: () => void): Promise<void> {
  await waitFor(() => {
    flushPublish();
    assert();
  });
}

beforeEach(() => {
  pendingFrames.clear();
  nextFrameId = 1;
  frameNow = 0;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    const id = nextFrameId++;
    pendingFrames.set(id, cb);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    pendingFrames.delete(id);
  });
  fetchBookStub = () => Promise.reject(new Error("fetchBook stub 未设置"));
  // 默认无种子：绝大多数用例测的是 WS 语义，不该被播种干扰。
  fetchTradesStub = () => Promise.resolve([]);
  makeRuntime();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/**
 * 每例一个干净 QueryClient（`/trades` 冷启动种子走 React Query）。
 * `retry: false` —— 失败要立刻可断言，不等指数退避。
 */
function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function QueryWrapper({ children }: { children: ReactNode }) {
    return createElement(
      QueryClientProvider,
      { client },
      createElement(
        PredictionRuntimeProvider,
        { deps: { createRuntime: () => runtime } },
        children,
      ),
    );
  };
}

/** 默认渲染 Spain 那一侧，对侧 = Argentina（两侧的成交帧都要订，Last 取较新）。 */
const render = (
  tokenId: string,
  siblingTokenId: string = ARGENTINA_TOKEN,
  conditionId: string | null = null,
) =>
  renderHook(
    ({ token }) => usePredictionOrderBook({ tokenId: token, siblingTokenId, conditionId }),
    { initialProps: { token: tokenId }, wrapper: makeWrapper() },
  );

describe("usePredictionOrderBook —— REST 首帧播种", () => {
  it("REST 首帧播种 ladder + tick（冷启动只能由 REST 给：WS 命中既有 channel 拿不到 initial_dump）", async () => {
    fetchBookStub = () => Promise.resolve(mapBook(spainRestBook));
    const { result } = render(SPAIN_TOKEN);

    expect(result.current.status).toBe("loading");
    await waitForPublished(() => expect(result.current.status).toBe("ready"));

    // ACL 已归一为最优价优先 ⇒ 首档即真最优价（取原始序首档会拿到灰尘价 0.001 / 天价 0.999）。
    expect(result.current.view.bestBid?.toFixed(3)).toBe("0.581");
    expect(result.current.view.bestAsk?.toFixed(3)).toBe("0.582");
    // tick 从 `/book` 顺带白拿，不另打 /tick-size。
    expect(result.current.tickSize?.toFixed(3)).toBe("0.001");
  });

  it("REST 失败 → error 态（空盘口 ≠ 加载中 ≠ 取数失败，三态可辨）", async () => {
    fetchBookStub = () => Promise.reject(new Error("boom"));
    const { result } = render(SPAIN_TOKEN);

    await waitForPublished(() => expect(result.current.status).toBe("error"));
    expect(result.current.view.bids).toEqual([]);
  });

  it("error → retry() 重新取数 → 恢复 ready（不必收起面板再展开）", async () => {
    let attempt = 0;
    fetchBookStub = () => {
      attempt += 1;
      return attempt === 1
        ? Promise.reject(new Error("boom"))
        : Promise.resolve(mapBook(spainRestBook));
    };
    const { result } = render(SPAIN_TOKEN);
    await waitForPublished(() => expect(result.current.status).toBe("error"));

    act(() => result.current.retry());

    await waitForPublished(() => expect(result.current.status).toBe("ready"));
    expect(result.current.view.bestBid?.toFixed(3)).toBe("0.581");
    expect(attempt).toBe(2);
  });

  it("ready 态调 retry → 什么都不做（不把好端端的盘口打回加载态白闪一下）", async () => {
    let attempts = 0;
    fetchBookStub = () => {
      attempts += 1;
      return Promise.resolve(mapBook(spainRestBook));
    };
    const { result } = render(SPAIN_TOKEN);
    await waitForPublished(() => expect(result.current.status).toBe("ready"));

    act(() => result.current.retry());

    expect(result.current.status).toBe("ready");
    expect(result.current.view.bestBid?.toFixed(3)).toBe("0.581");
    expect(attempts).toBe(1); // 没有多打一发
  });

  it("retry 再次失败 → 仍是 error（不卡在 loading）", async () => {
    fetchBookStub = () => Promise.reject(new Error("boom"));
    const { result } = render(SPAIN_TOKEN);
    await waitForPublished(() => expect(result.current.status).toBe("error"));

    act(() => result.current.retry());

    await waitForPublished(() => expect(result.current.status).toBe("error"));
  });

  it("该 token 真没挂单 → ready + 两侧空 + spread null（不臆造 0）", async () => {
    fetchBookStub = () => Promise.resolve(mapBook({ ...spainRestBook, bids: [], asks: [] }));
    const { result } = render(SPAIN_TOKEN);

    await waitForPublished(() => expect(result.current.status).toBe("ready"));
    expect(result.current.view.bids).toEqual([]);
    expect(result.current.view.asks).toEqual([]);
    expect(result.current.view.spread).toBeNull();
  });
});

describe("usePredictionOrderBook —— 盘口已终结（404）", () => {
  it("404 → ended 态（不是 error：已结算市场不该显示假的取数失败）", async () => {
    fetchBookStub = (tokenId) => Promise.reject(new BookNotFoundError(tokenId));
    const { result } = render(SPAIN_TOKEN);

    await waitForPublished(() => expect(result.current.status).toBe("ended"));
    expect(result.current.view.bids).toEqual([]);
    expect(result.current.view.asks).toEqual([]);
  });

  it("⚠️ 终结态 retry() 不可用——重试一万次也还是 404（正是既有线上 bug 的症状）", async () => {
    let attempts = 0;
    fetchBookStub = (tokenId) => {
      attempts += 1;
      return Promise.reject(new BookNotFoundError(tokenId));
    };
    const { result } = render(SPAIN_TOKEN);
    await waitForPublished(() => expect(result.current.status).toBe("ended"));

    act(() => result.current.retry());

    expect(result.current.status).toBe("ended");
    expect(attempts).toBe(1); // 没有多打一发徒劳的请求
  });

  it("终结 vs 失败可辨：网络失败仍是 error 且 retry 可恢复", async () => {
    let attempt = 0;
    fetchBookStub = () => {
      attempt += 1;
      return attempt === 1
        ? Promise.reject(new Error("network down"))
        : Promise.resolve(mapBook(spainRestBook));
    };
    const { result } = render(SPAIN_TOKEN);

    await waitForPublished(() => expect(result.current.status).toBe("error"));
    act(() => result.current.retry());
    await waitForPublished(() => expect(result.current.status).toBe("ready"));
  });

  it("终结态摘掉盘口 handler——陈旧 WS 帧再也改不了这本已不存在的账", async () => {
    fetchBookStub = (tokenId) => Promise.reject(new BookNotFoundError(tokenId));
    // 只渲染一侧、且 sibling 同为该 token，避免对侧成交订阅把 refcount 撑着。
    const { result } = render(SPAIN_TOKEN, SPAIN_TOKEN);

    await waitForPublished(() => expect(result.current.status).toBe("ended"));
    // ⚠️ 口径限定在「盘口 handler 已摘」，**不是「socket 订阅已退」**：成交 feed 仍 retain 着该 token
    // （Last 与 ladder 的订阅面本就不同）⇒ refcount 不归零、WS 字节并没省下。省的是 REST 与 ladder 写入。
    emitAndPublish(bookFrame({ ...spainRestBook, timestamp: "1784217999999" }));

    expect(result.current.status).toBe("ended");
    expect(result.current.view.bids).toEqual([]);
  });

  it("⚠️ 终结态无条件落地：WS 残帧先到也不得把面板留在 ready", async () => {
    let resolveBook: (() => void) | null = null;
    fetchBookStub = (tokenId) =>
      new Promise((_, reject) => {
        resolveBook = () => reject(new BookNotFoundError(tokenId));
      });
    const { result } = render(SPAIN_TOKEN);

    // WS 先塞进来一本（真实里是订阅残留 / 自愈重同步帧）。
    emitAndPublish(bookFrame(spainRestBook));
    await waitForPublished(() => expect(result.current.status).toBe("ready"));

    // 随后服务端说这本账不存在 —— 服务端事实压过任何 WS 残帧。
    act(() => resolveBook?.());
    await waitForPublished(() => expect(result.current.status).toBe("ended"));
  });
});

describe("usePredictionOrderBook —— WS 增量接续", () => {
  it("REST 首帧 → WS price_change 增量接续（同价整档替换 / size=0 删档）", async () => {
    fetchBookStub = () => Promise.resolve(mapBook(spainRestBook));
    const { result } = render(SPAIN_TOKEN);
    await waitForPublished(() => expect(result.current.status).toBe("ready"));

    emitAndPublish(
      priceChangeFrame("1784217430000", [
        // 最优买整档替换（真实帧形状：market 级 price_changes[]）
        { asset_id: SPAIN_TOKEN, price: "0.581", size: "200000", side: "BUY" },
        // 最优卖撤单 → 删档，最优卖让位给 0.583
        { asset_id: SPAIN_TOKEN, price: "0.582", size: "0", side: "SELL" },
      ]),
    );

    expect(result.current.view.bids[0]?.shares.toFixed(0)).toBe("200000");
    expect(result.current.view.bestAsk?.toFixed(3)).toBe("0.583");
  });

  it("price_change 是 market 级帧：只订 Yes 也会收到 No 的 change ⇒ 按 asset_id 分组，不串台", async () => {
    fetchBookStub = () => Promise.resolve(mapBook(spainRestBook));
    const { result } = render(SPAIN_TOKEN);
    await waitForPublished(() => expect(result.current.status).toBe("ready"));

    // 同一帧携带对侧 token 的变更——本 token 的 ladder 必须纹丝不动。
    emitAndPublish(
      priceChangeFrame("1784217430000", [
        { asset_id: ARGENTINA_TOKEN, price: "0.418", size: "999999", side: "BUY" },
      ]),
    );

    expect(result.current.view.bids[0]?.shares.toFixed(2)).toBe("126756.38");
    expect(result.current.view.bestBid?.toFixed(3)).toBe("0.581");
  });

  it("`book` 全量帧整本替换（每笔成交后的自愈重同步点，把 delta 漂移窗口钉死在两笔成交之间）", async () => {
    fetchBookStub = () => Promise.resolve(mapBook(spainRestBook));
    const { result } = render(SPAIN_TOKEN);
    await waitForPublished(() => expect(result.current.status).toBe("ready"));

    emitAndPublish(
      bookFrame({
        ...spainRestBook,
        timestamp: "1784217440000",
        bids: [{ price: "0.500", size: "10" }],
        asks: [{ price: "0.520", size: "20" }],
      }),
    );

    // 整本替换 = 旧档全部消失，不是 merge。
    expect(result.current.view.bids).toHaveLength(1);
    expect(result.current.view.asks).toHaveLength(1);
    expect(result.current.view.bestBid?.toFixed(3)).toBe("0.500");
    expect(result.current.view.spread?.toFixed(3)).toBe("0.020");
  });
});

describe("usePredictionOrderBook —— 发布合并（150ms 上限）", () => {
  /** 从可视投影里按价取一档的挂量（找不到 = 该档已被删）。 */
  const sharesAt = (rows: readonly { price: BigNumber; shares: BigNumber }[], price: string) =>
    rows.find((row) => row.price.toFixed(3) === price)?.shares.toFixed(0) ?? null;

  it("🔴 一个窗口内的多条 delta 逐条叠加，一条都不丢（delta 落在**未发布**的最新账上）", async () => {
    fetchBookStub = () => Promise.resolve(mapBook(spainRestBook));
    const { result } = render(SPAIN_TOKEN);
    await waitForPublished(() => expect(result.current.status).toBe("ready"));

    // 同一个发布窗口内连来三条改**不同档**的 delta，中途一次都不驱动发布。
    // 若 reduce 仍读「已发布」那本，三条会全叠在同一个陈旧 base 上、后一条覆盖前两条 ⇒ 静默丢单。
    emit(
      priceChangeFrame("1784217430001", [
        { asset_id: SPAIN_TOKEN, price: "0.581", size: "111", side: "BUY" },
      ]),
    );
    emit(
      priceChangeFrame("1784217430002", [
        { asset_id: SPAIN_TOKEN, price: "0.582", size: "222", side: "SELL" },
      ]),
    );
    emit(
      priceChangeFrame("1784217430003", [
        { asset_id: SPAIN_TOKEN, price: "0.580", size: "333", side: "BUY" },
      ]),
    );

    flushPublish();

    expect(sharesAt(result.current.view.bids, "0.581")).toBe("111");
    expect(sharesAt(result.current.view.asks, "0.582")).toBe("222");
    expect(sharesAt(result.current.view.bids, "0.580")).toBe("333");
  });

  it("窗口内不发布：未驱动帧前屏上仍是上一次发布的那本（这正是降 CPU 的机制本身）", async () => {
    fetchBookStub = () => Promise.resolve(mapBook(spainRestBook));
    const { result } = render(SPAIN_TOKEN);
    await waitForPublished(() => expect(result.current.status).toBe("ready"));

    emit(
      priceChangeFrame("1784217430001", [
        { asset_id: SPAIN_TOKEN, price: "0.581", size: "111", side: "BUY" },
      ]),
    );

    expect(sharesAt(result.current.view.bids, "0.581")).toBe("126756"); // 尚未发布
    flushPublish();
    expect(sharesAt(result.current.view.bids, "0.581")).toBe("111");
  });

  it("窗口内多笔成交只发布最新那笔，且乱序的旧帧不得让 Last 倒退", async () => {
    fetchBookStub = () => Promise.resolve(mapBook(spainRestBook));
    const { result } = render(SPAIN_TOKEN);
    await waitForPublished(() => expect(result.current.status).toBe("ready"));

    // 同窗口内先到新帧、后到旧帧。守卫若比的是「已发布」那笔（此刻还是 null），两条都会放行，
    // latest-wins 会让**旧的**那笔赢 ⇒ Last 倒退。
    emit(tradeFrame(SPAIN_TOKEN, "0.590", "1784217430000"));
    emit(tradeFrame(SPAIN_TOKEN, "0.570", "1784217420000"));

    flushPublish();

    expect(result.current.lastTradePrice?.toFixed(3)).toBe("0.590");
  });
});

describe("usePredictionOrderBook —— 双向竞态守卫", () => {
  it("早于当前 ladder 时刻的 delta 被丢弃", async () => {
    fetchBookStub = () => Promise.resolve(mapBook(spainRestBook));
    const { result } = render(SPAIN_TOKEN);
    await waitForPublished(() => expect(result.current.status).toBe("ready"));

    // 快照时刻 1784217422077；这条 delta 更早 ⇒ 丢弃。
    emitAndPublish(
      priceChangeFrame("1784217400000", [
        { asset_id: SPAIN_TOKEN, price: "0.581", size: "1", side: "BUY" },
      ]),
    );

    expect(result.current.view.bids[0]?.shares.toFixed(2)).toBe("126756.38");
  });

  it("⚠️ 迟到的 REST 快照不得覆盖更新的 ladder（内核留的缺口，feed 层补）", async () => {
    // REST 慢：先让 WS 把更新的 ladder 建起来，REST 首帧才落地。
    let resolveRest: (book: MappedBook) => void = () => undefined;
    fetchBookStub = () => new Promise<MappedBook>((resolve) => (resolveRest = resolve));
    const { result } = render(SPAIN_TOKEN);

    // WS 先给一本更新的（timestamp 更大）。
    emitAndPublish(
      bookFrame({
        ...spainRestBook,
        timestamp: "1784217999999",
        bids: [{ price: "0.700", size: "5" }],
        asks: [{ price: "0.710", size: "5" }],
      }),
    );
    expect(result.current.view.bestBid?.toFixed(3)).toBe("0.700");

    // 迟到的 REST 快照（时刻更早）落地 —— 绝不能把更新的 ladder 打回去。
    await act(async () => {
      resolveRest(mapBook(spainRestBook));
      await Promise.resolve();
    });
    flushPublish();

    expect(result.current.view.bestBid?.toFixed(3)).toBe("0.700");
    expect(result.current.status).toBe("ready");
  });

  it("⚠️ 播种前到达的 delta 不得凭空造 ladder（否则它会顶掉随后的 REST 首帧）", async () => {
    // 现场抓到的真 bug：delta 落在空 ladder（timestamp "0"）上 → 造出一本只有零星几档的假 ladder，
    // 且其时刻**新于** REST 首帧 ⇒ 迟到守卫反过来把真首帧当陈旧丢弃，面板永久停在那本残缺账上。
    // 纪律：**没有 base 的 delta 无意义**——播种前一律丢，播种后由时刻守卫接管。
    let resolveRest: (book: MappedBook) => void = () => undefined;
    fetchBookStub = () => new Promise<MappedBook>((resolve) => (resolveRest = resolve));
    const { result } = render(SPAIN_TOKEN);

    // REST 在途；WS 先来一条更新时刻的 delta。
    emitAndPublish(
      priceChangeFrame("1784217999999", [
        { asset_id: SPAIN_TOKEN, price: "0.700", size: "5", side: "BUY" },
      ]),
    );
    // 无 base ⇒ 不认；仍是加载态，不是「一档 70¢ 的盘口」。
    expect(result.current.status).toBe("loading");
    expect(result.current.view.bids).toEqual([]);

    await act(async () => {
      resolveRest(mapBook(spainRestBook));
      await Promise.resolve();
    });
    flushPublish();

    // REST 首帧照常播种（没被那条早到的 delta 顶掉）。
    expect(result.current.status).toBe("ready");
    expect(result.current.view.bestBid?.toFixed(3)).toBe("0.581");
    expect(result.current.view.bids).toHaveLength(3);
  });

  it("REST 失败后到达的 delta 同样不凭空造 ladder（失败态一样没 base）", async () => {
    fetchBookStub = () => Promise.reject(new Error("boom"));
    const { result } = render(SPAIN_TOKEN);
    await waitForPublished(() => expect(result.current.status).toBe("error"));

    emitAndPublish(
      priceChangeFrame("1784217999999", [
        { asset_id: SPAIN_TOKEN, price: "0.700", size: "5", side: "BUY" },
      ]),
    );

    // 错误态不会被一条 delta 洗成「有盘口」的假象。
    expect(result.current.status).toBe("error");
    expect(result.current.view.bids).toEqual([]);
  });

  it("迟到的 WS 快照同样不覆盖更新的 ladder", async () => {
    fetchBookStub = () => Promise.resolve(mapBook(spainRestBook));
    const { result } = render(SPAIN_TOKEN);
    await waitForPublished(() => expect(result.current.status).toBe("ready"));

    emitAndPublish(
      bookFrame({
        ...spainRestBook,
        timestamp: "1784217000000", // 早于 REST 首帧的 1784217422077
        bids: [{ price: "0.100", size: "1" }],
        asks: [{ price: "0.900", size: "1" }],
      }),
    );

    expect(result.current.view.bestBid?.toFixed(3)).toBe("0.581");
  });
});

describe("usePredictionOrderBook —— Last（跟随所选侧）", () => {
  it("冷启动无成交帧 → null（显 `—`；REST 那个方向不可知的字段救不了场）", async () => {
    fetchBookStub = () => Promise.resolve(mapBook(spainRestBook));
    const { result } = render(SPAIN_TOKEN);
    await waitForPublished(() => expect(result.current.status).toBe("ready"));

    expect(result.current.lastTradePrice).toBeNull();
  });

  it("本侧成交帧 → 直接用（帧的 asset_id 自证方向）", async () => {
    fetchBookStub = () => Promise.resolve(mapBook(spainRestBook));
    const { result } = render(SPAIN_TOKEN);
    await waitForPublished(() => expect(result.current.status).toBe("ready"));

    emitAndPublish(tradeFrame(SPAIN_TOKEN, "0.583", "1784217430000"));

    expect(result.current.lastTradePrice?.toFixed(3)).toBe("0.583");
  });

  it("对侧成交帧 → 取补数 1−p（实测形态：成交恒记在某一侧，NO tab 只能靠这条）", async () => {
    fetchBookStub = () => Promise.resolve(mapBook(spainRestBook));
    const { result } = render(SPAIN_TOKEN);
    await waitForPublished(() => expect(result.current.status).toBe("ready"));

    // 帧属对侧 token（market 级 socket 上两侧的帧都会来）。
    emitAndPublish(tradeFrame(ARGENTINA_TOKEN, "0.417", "1784217430000"));

    expect(result.current.lastTradePrice?.toFixed(3)).toBe("0.583");
  });

  it("两侧都有成交 → 取较新的那笔", async () => {
    fetchBookStub = () => Promise.resolve(mapBook(spainRestBook));
    const { result } = render(SPAIN_TOKEN);
    await waitForPublished(() => expect(result.current.status).toBe("ready"));

    emitAndPublish(tradeFrame(SPAIN_TOKEN, "0.583", "1784217430000"));
    // 对侧更新的一笔 → 补数后取代本侧那笔。
    emitAndPublish(tradeFrame(ARGENTINA_TOKEN, "0.400", "1784217440000"));
    expect(result.current.lastTradePrice?.toFixed(3)).toBe("0.600");

    // 本侧再来更新的一笔 → 换回本侧原值。
    emitAndPublish(tradeFrame(SPAIN_TOKEN, "0.585", "1784217450000"));
    expect(result.current.lastTradePrice?.toFixed(3)).toBe("0.585");
  });

  it("切侧 → Last 立即换成该侧计价（同一笔成交，两侧读数互为补数）", async () => {
    fetchBookStub = () => Promise.resolve(mapBook(spainRestBook));
    const { result, rerender } = renderHook(
      ({ token, sibling }) => usePredictionOrderBook({ tokenId: token, siblingTokenId: sibling }),
      { initialProps: { token: SPAIN_TOKEN, sibling: ARGENTINA_TOKEN }, wrapper: makeWrapper() },
    );
    await waitForPublished(() => expect(result.current.status).toBe("ready"));

    emitAndPublish(tradeFrame(SPAIN_TOKEN, "0.583", "1784217430000"));
    expect(result.current.lastTradePrice?.toFixed(3)).toBe("0.583");

    // 切到对侧：同一笔成交此刻属「对侧」⇒ 读数须翻成 1−0.583，不闪现上一侧的 0.583。
    rerender({ token: ARGENTINA_TOKEN, sibling: SPAIN_TOKEN });
    expect(result.current.lastTradePrice?.toFixed(3)).toBe("0.417");
  });
});

describe("usePredictionOrderBook —— Last 的 `/trades` 冷启动播种", () => {
  const CONDITION_ID = "0x4ae600563164d0c4cc4578f43e8e569f2665a55e95d04bc68cd1281b01dfc03c";
  /** 已归一为毫秒的种子（ACL 的秒→毫秒换算自有单测，此处只测接合）。 */
  const seed = (assetId: string, price: string, timestampMs: string): MarketTradeObservation => ({
    assetId,
    price: new BigNumber(price),
    timestampMs,
  });

  it("冷启动即有 Last（这正是本票的存在理由：5m 窗口等不起下一笔 WS 成交）", async () => {
    fetchBookStub = () => Promise.resolve(mapBook(spainRestBook));
    fetchTradesStub = () => Promise.resolve([seed(SPAIN_TOKEN, "0.579", "1784217420000")]);
    const { result } = render(SPAIN_TOKEN, ARGENTINA_TOKEN, CONDITION_ID);

    await waitForPublished(() => expect(result.current.lastTradePrice?.toFixed(3)).toBe("0.579"));
  });

  it("对侧的种子取补数（一发覆盖两侧，不为对侧多打一发）", async () => {
    fetchBookStub = () => Promise.resolve(mapBook(spainRestBook));
    fetchTradesStub = () => Promise.resolve([seed(ARGENTINA_TOKEN, "0.417", "1784217420000")]);
    const { result } = render(SPAIN_TOKEN, ARGENTINA_TOKEN, CONDITION_ID);

    await waitForPublished(() => expect(result.current.lastTradePrice?.toFixed(3)).toBe("0.583"));
  });

  it("⚠️ 种子不覆盖更新的 WS 帧，WS 到达后正常接管", async () => {
    fetchBookStub = () => Promise.resolve(mapBook(spainRestBook));
    // 种子比随后的 WS 帧旧。
    fetchTradesStub = () => Promise.resolve([seed(SPAIN_TOKEN, "0.579", "1784217420000")]);
    const { result } = render(SPAIN_TOKEN, ARGENTINA_TOKEN, CONDITION_ID);
    await waitForPublished(() => expect(result.current.lastTradePrice?.toFixed(3)).toBe("0.579"));

    emitAndPublish(tradeFrame(SPAIN_TOKEN, "0.590", "1784217430000"));

    expect(result.current.lastTradePrice?.toFixed(3)).toBe("0.590");
  });

  it("⚠️ 迟到的种子不得顶掉已到达的更新 WS 帧（时刻纪律，非到达序）", async () => {
    fetchBookStub = () => Promise.resolve(mapBook(spainRestBook));
    let releaseSeed: (() => void) | null = null;
    fetchTradesStub = () =>
      new Promise((resolve) => {
        releaseSeed = () => resolve([seed(SPAIN_TOKEN, "0.579", "1784217420000")]);
      });
    const { result } = render(SPAIN_TOKEN, ARGENTINA_TOKEN, CONDITION_ID);
    await waitForPublished(() => expect(result.current.status).toBe("ready"));

    // WS 先到且更新。
    emitAndPublish(tradeFrame(SPAIN_TOKEN, "0.590", "1784217430000"));
    expect(result.current.lastTradePrice?.toFixed(3)).toBe("0.590");

    // 种子姗姗来迟，但它更旧 ⇒ 不得把读数打回 0.579。
    await act(async () => {
      releaseSeed?.();
      await Promise.resolve();
    });
    flushPublish();
    expect(result.current.lastTradePrice?.toFixed(3)).toBe("0.590");
  });

  it("播种失败不把面板打成错误态——Last 退回 `—`，盘口本身不受影响", async () => {
    fetchBookStub = () => Promise.resolve(mapBook(spainRestBook));
    fetchTradesStub = () => Promise.reject(new Error("data-api down"));
    const { result } = render(SPAIN_TOKEN, ARGENTINA_TOKEN, CONDITION_ID);

    await waitForPublished(() => expect(result.current.status).toBe("ready"));
    expect(result.current.view.bestBid?.toFixed(3)).toBe("0.581");
    expect(result.current.lastTradePrice).toBeNull();
  });

  it("⚠️ 已终结的盘不播种——`/trades` 对已结算 market 仍返 200 + 陈旧历史（与 /book 的 404 不同调）", async () => {
    fetchBookStub = (tokenId) => Promise.reject(new BookNotFoundError(tokenId));
    let seedCalls = 0;
    fetchTradesStub = () => {
      seedCalls += 1;
      return Promise.resolve([seed(SPAIN_TOKEN, "0.579", "1784217420000")]);
    };
    const { result } = render(SPAIN_TOKEN, ARGENTINA_TOKEN, CONDITION_ID);

    await waitForPublished(() => expect(result.current.status).toBe("ended"));
    expect(seedCalls).toBe(0);
    expect(result.current.lastTradePrice).toBeNull();
  });

  it("无 conditionId → 不发请求，退回纯 WS 行为（冷启动显 `—`）", async () => {
    fetchBookStub = () => Promise.resolve(mapBook(spainRestBook));
    let seedCalls = 0;
    fetchTradesStub = () => {
      seedCalls += 1;
      return Promise.resolve([seed(SPAIN_TOKEN, "0.579", "1784217420000")]);
    };
    const { result } = render(SPAIN_TOKEN);

    await waitForPublished(() => expect(result.current.status).toBe("ready"));
    expect(seedCalls).toBe(0);
    expect(result.current.lastTradePrice).toBeNull();
  });
});

describe("usePredictionOrderBook —— 切侧/切行不串台", () => {
  it("切 token 后不漏出旧 token 的 ladder（per-token store 结构性隔离）", async () => {
    fetchBookStub = (tokenId) =>
      tokenId === SPAIN_TOKEN
        ? Promise.resolve(mapBook(spainRestBook))
        : new Promise<MappedBook>(() => undefined); // Argentina 的 REST 悬着不返回

    const { result, rerender } = renderHook(
      ({ token }) => usePredictionOrderBook({ tokenId: token, siblingTokenId: "sibling" }),
      { initialProps: { token: SPAIN_TOKEN }, wrapper: makeWrapper() },
    );
    await waitForPublished(() => expect(result.current.status).toBe("ready"));
    expect(result.current.view.bestBid?.toFixed(3)).toBe("0.581");

    // 切到对侧：新 token 的 book 尚未到达 —— 必须回到 loading，绝不闪现旧侧残留。
    rerender({ token: ARGENTINA_TOKEN });

    expect(result.current.status).toBe("loading");
    expect(result.current.view.bids).toEqual([]);
    expect(result.current.view.bestBid).toBeNull();
  });
});
