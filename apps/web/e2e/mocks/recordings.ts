import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * 夹具数据原语（ADR-0050）——把 e2e:record 冻结的真帧读进来 + 纯构造/变换。
 * 只此一处读盘。**策略**（required/emptyDefault/computed）不在这——见 `fixtureRegistry.ts`。
 */
const REC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "recordings");

/** 读一条录制；文件缺失回 `undefined`（是否炸/回空由 registry 策略决定，不在此静默兜底）。 */
export function load<T = unknown>(file: string): T | undefined {
  const p = path.join(REC_DIR, file);
  if (!fs.existsSync(p)) return undefined;
  return JSON.parse(fs.readFileSync(p, "utf-8")) as T;
}

/** `{ channel, data }` WS 帧。 */
export interface WsFrame {
  channel: string;
  data: unknown;
}

export interface RecordedCandle {
  readonly t: number;
  readonly T: number;
  readonly s: string;
  readonly i: string;
  readonly o: string;
  readonly c: string;
  readonly h: string;
  readonly l: string;
  readonly v: string;
  readonly n: number;
}

interface KlineRecording {
  readonly recordedClockMs: number;
  readonly candles: Readonly<Record<string, ReadonlyArray<RecordedCandle>>>;
}

/**
 * 账户数据剥仓——确定性基线（transform，挂在 registry 的 clearinghouseState 条目上）。
 *
 * 录制的 DEV 钱包含真实持仓，且全仓持仓 `liquidationPx=null`，会触发 TradingView
 * `createPositionLine(null)` 崩溃连累整页（见 ADR-0050 已知 bug 记录）。故默认清空
 * assetPositions；有持仓的场景由 spec 经 hlMock override 注入（带非 null liq 的逐仓仓）。
 */
export function stripPositions(rec: unknown): unknown {
  if (rec && typeof rec === "object") {
    return { ...(rec as Record<string, unknown>), assetPositions: [] };
  }
  return emptyClearinghouseState();
}

/** WS clearinghouseState 帧的剥仓变换（同 `stripPositions`，作用在 `data.clearinghouseState`）。 */
export function stripPositionsWs(frame: WsFrame | null): WsFrame | null {
  if (!frame) return null;
  const data = frame.data as { clearinghouseState?: Record<string, unknown> } | null;
  if (data?.clearinghouseState) {
    return {
      channel: frame.channel,
      data: { ...data, clearinghouseState: { ...data.clearinghouseState, assetPositions: [] } },
    };
  }
  return frame;
}

/** 把录制帧的 `data.coin` 改写成被订阅的 coin（用 BTC shape 服务任意 coin）。 */
export function coerceCoin(frame: WsFrame | null, coin: string | undefined): WsFrame | null {
  if (!frame || !coin) return frame;
  const data = frame.data as { coin?: string } | null;
  if (data && typeof data === "object" && "coin" in data && data.coin !== coin) {
    return { channel: frame.channel, data: { ...data, coin } };
  }
  return frame;
}

/**
 * 用户维度 channel 的合成帧改写：`data.coin` + `data.user` 都对齐被订阅的值。
 * SDK 对 `activeAssetData` 这类 channel **同时按 coin 与 user 过滤**回调
 * （`e.detail.user === payload.user`）——只改 coin 的话帧会被静默丢弃、UI 恒印 `--`。
 */
export function coerceCoinAndUser(
  frame: WsFrame | null,
  coin: string | undefined,
  user: string | undefined,
): WsFrame | null {
  const withCoin = coerceCoin(frame, coin);
  if (!withCoin || !user) return withCoin;
  const data = withCoin.data as { user?: string } | null;
  if (data && typeof data === "object" && "user" in data && data.user !== user) {
    return { channel: withCoin.channel, data: { ...data, user } };
  }
  return withCoin;
}

/** HL K 线 interval 串 → 毫秒。夹具平移要按周期对齐，故必须认识周期长度。 */
const INTERVAL_MS: Readonly<Record<string, number>> = {
  "1m": 60_000,
  "3m": 180_000,
  "5m": 300_000,
  "15m": 900_000,
  "30m": 1_800_000,
  "1h": 3_600_000,
  "2h": 7_200_000,
  "4h": 14_400_000,
  "8h": 28_800_000,
  "12h": 43_200_000,
  "1d": 86_400_000,
  "3d": 259_200_000,
  "1w": 604_800_000,
  "1M": 2_592_000_000,
};

/**
 * 录制时刻 → 页面所认为的「当下」的平移量（按周期对齐），**每个周期只算一次**。
 *
 * 🔴 不平移就是「图表恒零 bar」（SIGLA-82）：TV 按**当下**时间要窗口，而 kline.json 是冻结的，
 * 早就滑出窗口 ⇒ `getBars` 回 `noData` ⇒ 主 series 一根 bar 没有 ⇒ 持仓线一建就抛 "Value is null"。
 * 平移只动时间戳、不动 OHLCV。
 *
 * 基准取**首个请求的 `endTime`** 而不是 `Date.now()`：mock 跑在 Node 里，读不到 `page.clock`
 * 钉住的页面时钟。钉了时钟的差分层（`fixtures/differential.ts` 钉到 `recordedClockMs`）由此
 * 自然算出 shift≈0，行为与改前一致；没钉时钟的默认层才平移到当下。首个请求定死 delta ⇒
 * 分段拉取（chunked getBars）之间不会错位。
 */
const shiftCache = new Map<string, number>();
function intervalShiftMs(interval: string, recordedClockMs: number, endTime: number): number {
  const cached = shiftCache.get(interval);
  if (cached !== undefined) return cached;
  const step = INTERVAL_MS[interval];
  // 认不出的周期不平移（宁可空，也不给出错位到半根 bar 上的数据）。
  // recordedClockMs 缺失时同样不平移——算出 NaN 会把全部 bar 静默过滤光，
  // 表现就是「图表空着但谁也不报错」，正是本票要根除的那种假象。
  if (!Number.isSafeInteger(recordedClockMs)) {
    throw new Error("FIXTURE_GAP: kline.json 缺少有效 recordedClockMs，无法平移 K 线窗口");
  }
  const shift = step ? Math.floor((endTime - recordedClockMs) / step) * step : 0;
  shiftCache.set(interval, shift);
  return shift;
}

/** 从冻结的 HL testnet recording 按请求窗口筛选 K 线（录制窗口按周期平移到当下）。 */
export function candleSnapshot(req: {
  coin?: string;
  interval?: string;
  startTime?: number;
  endTime?: number;
}): Array<Record<string, unknown>> {
  const { coin = "BTC", interval, startTime, endTime } = req;
  if (!interval || startTime === undefined || endTime === undefined) return [];
  if (!(endTime > startTime)) return [];

  const recording = load<KlineRecording>("kline.json");
  if (!recording) return [];
  const candles = recording.candles[interval] ?? [];
  const shift = intervalShiftMs(interval, recording.recordedClockMs, endTime);
  return candles
    .map((candle) => ({ ...candle, t: candle.t + shift, T: candle.T + shift }))
    .filter(({ t }) => t >= startTime && t <= endTime)
    .map((candle) => ({ ...candle, s: coin, i: interval }));
}

export function recordedKlineClockMs(): number {
  const recording = load<KlineRecording>("kline.json");
  if (!recording || !Number.isSafeInteger(recording.recordedClockMs)) {
    throw new Error("FIXTURE_GAP: kline.json 缺少有效 recordedClockMs");
  }
  return recording.recordedClockMs;
}

export function emptyClearinghouseState(): unknown {
  const ms = { accountValue: "0", totalNtlPos: "0", totalRawUsd: "0", totalMarginUsed: "0" };
  return {
    marginSummary: ms,
    crossMarginSummary: ms,
    crossMaintenanceMarginUsed: "0",
    withdrawable: "0",
    assetPositions: [],
    time: 0,
  };
}

/**
 * 场景：真实持仓账户（录制的 DEV 钱包原始态，含全仓持仓 `liquidationPx=null`）。
 * 用于回归验证图表 overlay null-price 守卫（见 ADR-0050 + applyOverlays 修复）。
 */
export const scenarios = {
  accountWithPositions: () => ({
    info: load<unknown>("info-clearinghouseState.json") ?? emptyClearinghouseState(),
    ws: load<WsFrame>("ws-clearinghouseState.json") ?? null,
  }),
  /**
   * 场景：有挂单账户（录制的 frontendOpenOrders：BTC 限价买单 oid 55693746602）。
   * registry 默认干净基线（`frontendOpenOrders: []`），有挂单经此 override 注入
   * `test.use({ hlMock: { info: { frontendOpenOrders: scenarios.accountWithOrders() } } })`。
   */
  accountWithOrders: (): unknown => load<unknown[]>("info-frontendOpenOrders.json") ?? [],
};
