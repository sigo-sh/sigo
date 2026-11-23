import { z } from "zod";

import type { CandleStreamPort } from "../../application/archive/ports";
import type { CandleStreamInterval, StreamedBars } from "../../domain/archive/streamCandles";
import type { ArchiveCandle } from "../../domain/value-objects/marketData";
import { TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import { archiveCandle } from "./hlMarketData";

// 15m / 1m 行情流（SIGLA-2268、SIG-193，spec §6）。采集 DO 共用一条 realtime WS（ADR-0008），按币和周期订阅
// `candle`；各实例独立解码推送、记录订阅覆盖起点，保活和重连由 SDK 负责。
// - 推送是单根 K 线对象（2026-11-12 mainnet 实测；文档订阅表写 `Candle[]`，两种都收），字段同 REST `candleSnapshot`
//  （https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions）。
// - 连着 = 连接在线且这个币的订阅确认过：取确认时刻与这次上线时刻中较晚的。SDK 断线重连后会自己重订已确认的订阅，不再回调
//   确认，所以上线时刻就是重订的起点；SDK 丢了某个订阅（重订被拒等）由 `lost` 告知，共享 transport 退避重开、成功再确认。
// - 每 IP 最多 10 条连接、1000 个订阅（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits），
//   一条连接订阅全部主 DEX perp（2026-11-12 共 179 个）。

/** 更早的根交给 REST；1m 只保留 4 小时，限制全币种 WS 缓冲的内存。 */
const RETAIN_MS = { "15m": TIMEFRAME_MS["1d"], "1m": TIMEFRAME_MS["4h"] };

/** 一个币一条订阅的回调。 */
export interface CandleChannelHandlers {
  /** HL 确认了这条订阅（首订，或丢失后重开成功）。 */
  readonly confirmed: () => void;
  /** 一次推送（SDK 的 `candle` 事件，原样）。 */
  readonly push: (raw: unknown) => void;
  /** SDK 丢了这条已确认的订阅；共享 transport 会退避重开。 */
  readonly lost: (error: unknown) => void;
}

/** 共享 realtime 里本流用到的那一面；apps/strategy 用 `createHyperliquidRealtime` 装配。 */
export interface CandleChannels {
  /** 订阅一个币的 `candle`；返回退订。 */
  subscribe(
    coin: string,
    handlers: CandleChannelHandlers,
    interval: CandleStreamInterval,
  ): () => void;
  /** 连接是否在线（SDK keepAlive 收不到 pong 即判断线）。 */
  online(): boolean;
  /** 连接状态变化时通知；返回取消。 */
  onConnectionChange(listener: () => void): () => void;
}

/** 流出了状况（壳记日志）：订阅被 SDK 丢了、推送解码不了。 */
export type StreamProblem =
  | { readonly kind: "subscription_lost"; readonly coin: string }
  | { readonly kind: "decode_failed"; readonly coin: string };

export interface CandleStreamStatus {
  /** 这次上线的起点；不在线为 null。 */
  readonly onlineSince: number | null;
  /** 这次断开的起点；在线为 null。 */
  readonly downSince: number | null;
  /** 最近一次已结束的断开。 */
  readonly lastOutage: { readonly from: number; readonly to: number } | null;
}

const CandleSchema = z.object({
  t: z.number(),
  s: z.string(),
  i: z.string(),
  o: z.string(),
  c: z.string(),
  h: z.string(),
  l: z.string(),
  v: z.string(),
  n: z.number().int().min(0),
});

const PushSchema = z.union([CandleSchema, z.array(CandleSchema)]);

export class HlCandleStream implements CandleStreamPort {
  private readonly channels: CandleChannels;
  private readonly now: () => number;
  private readonly report: (problem: StreamProblem) => void;
  private readonly interval: CandleStreamInterval;
  /** 在订的币 → 退订。 */
  private readonly subscriptions = new Map<string, () => void>();
  /** 各币订阅确认的时刻（丢失时删掉）。 */
  private readonly confirmedAt = new Map<string, number>();
  /** 推送解码不了的币：不再从流里取，直到重新确认。 */
  private readonly undecodable = new Set<string>();
  private readonly pushed = new Map<string, Map<number, ArchiveCandle>>();
  private onlineSince: number | null;
  private downSince: number | null;
  private lastOutage: CandleStreamStatus["lastOutage"] = null;

  constructor(
    channels: CandleChannels,
    now: () => number,
    report: (problem: StreamProblem) => void,
    interval: CandleStreamInterval = "15m",
  ) {
    this.channels = channels;
    this.now = now;
    this.report = report;
    this.interval = interval;
    const online = channels.online();
    this.onlineSince = online ? now() : null;
    this.downSince = online ? null : now();
    channels.onConnectionChange(() => this.connectionChanged());
  }

  /** 要订阅的币（整组替换）：新币订阅、下架的退订并丢掉推送；顺带剪掉太旧的推送。采集 DO 每次唤醒调。 */
  setCoins(coins: readonly string[]): void {
    const next = new Set(coins);
    for (const coin of next) {
      if (!this.subscriptions.has(coin)) this.subscriptions.set(coin, this.subscribe(coin));
    }
    for (const [coin, unsubscribe] of [...this.subscriptions]) {
      if (next.has(coin)) continue;
      unsubscribe();
      this.subscriptions.delete(coin);
      this.confirmedAt.delete(coin);
      this.undecodable.delete(coin);
      this.pushed.delete(coin);
    }
    this.prune();
  }

  bars(coin: string): StreamedBars | null {
    if (!this.subscriptions.has(coin)) return null;
    const confirmed = this.confirmedAt.get(coin);
    const live =
      confirmed !== undefined && this.onlineSince !== null && !this.undecodable.has(coin);
    return {
      liveSince: live
        ? Math.max(confirmed, this.onlineSince!, this.now() - RETAIN_MS[this.interval])
        : null,
      bars: this.pushed.get(coin) ?? new Map(),
    };
  }

  status(): CandleStreamStatus {
    return {
      onlineSince: this.onlineSince,
      downSince: this.downSince,
      lastOutage: this.lastOutage,
    };
  }

  private subscribe(coin: string): () => void {
    return this.channels.subscribe(
      coin,
      {
        confirmed: () => {
          this.confirmedAt.set(coin, this.now());
          this.undecodable.delete(coin);
        },
        push: (raw) => this.record(coin, raw),
        lost: () => {
          this.confirmedAt.delete(coin);
          this.report({ kind: "subscription_lost", coin });
        },
      },
      this.interval,
    );
  }

  private connectionChanged(): void {
    const now = this.now();
    if (this.channels.online()) {
      if (this.onlineSince !== null) return;
      this.onlineSince = now;
      if (this.downSince !== null) this.lastOutage = { from: this.downSince, to: now };
      this.downSince = null;
    } else {
      if (this.downSince !== null) return;
      this.onlineSince = null;
      this.downSince = now;
    }
  }

  private record(coin: string, raw: unknown): void {
    const parsed = PushSchema.safeParse(raw);
    if (!parsed.success) {
      if (!this.undecodable.has(coin)) this.report({ kind: "decode_failed", coin });
      this.undecodable.add(coin);
      return;
    }
    const candles = Array.isArray(parsed.data) ? parsed.data : [parsed.data];
    for (const candle of candles) {
      if (candle.i !== this.interval || candle.s !== coin) continue;
      const series = this.pushed.get(coin) ?? new Map<number, ArchiveCandle>();
      series.set(candle.t, archiveCandle(candle));
      this.pushed.set(coin, series);
    }
  }

  private prune(): void {
    const horizon = this.now() - RETAIN_MS[this.interval];
    for (const series of this.pushed.values())
      for (const time of series.keys()) if (time < horizon) series.delete(time);
  }
}
