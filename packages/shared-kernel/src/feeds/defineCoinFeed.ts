/**
 * defineCoinFeed — per-coin 行情 feed 的声明式装配（ADR-0015 ②层）。
 *
 * 收编 marketDataFeeds/spotMarketDataFeeds 里逐个 feed 重写的仪式：
 * `new CoinFeed({ initial, open: (coin, store) => { const raf = createRaf...;
 *   const off = sub.subX(coin, m => raf.push(m)); return () => { off(); raf.cancel() } } })`。
 * teardown 的 `off(); raf.cancel()` 配对写了 5 遍——由本原语内化，调用方只声明
 * initial + subscribe + 合帧策略（latest / append）+ reduce。
 *
 * - `latest`：快照语义（l2Book / assetCtx）——一帧多推取最新，reduce(单帧) → state。
 * - `append`：追加流（trades）——一帧 buffer 累积，reduce(prev, 批) → state（保序不丢条）。
 */
import type { Unsubscribe } from "../hl-acl";
import { CoinFeed } from "./CoinFeed";
import type { FreshnessSource } from "./freshness";
import { createRafAppend } from "./rafAppend";
import { createRafLatest } from "./rafLatest";

/** 快照语义 feed：latest-wins 合帧。 */
export interface LatestCoinFeedSpec<Msg, S> {
  readonly mode: "latest";
  readonly initial: () => S;
  readonly subscribe: (coin: string, push: (msg: Msg) => void) => Unsubscribe;
  /**
   * 由最新一帧算出整个 state。`prev` 是接收层上一份 state——全量快照 channel 借它跨帧复用
   * 未变的对象（返回 `prev` 本身即「无变化」）。
   */
  readonly reduce: (msg: Msg, prev: S) => S;
  /** 见 `CoinFeedOptions.graceMs`；默认 0。 */
  readonly graceMs?: number | undefined;
  /** 见 `CoinFeedOptions.stateAfterClose`；默认重置回 `initial`。 */
  readonly stateAfterClose?: ((last: S) => S) | undefined;
  /** 见 `CoinFeedOptions.freshness`。 */
  readonly freshness?: ((coin: string) => FreshnessSource) | undefined;
}

/** 追加流 feed：一帧 buffer 累积后一次 reduce 进 state。 */
export interface AppendCoinFeedSpec<Item, S> {
  readonly mode: "append";
  readonly initial: () => S;
  readonly subscribe: (coin: string, push: (items: ReadonlyArray<Item>) => void) => Unsubscribe;
  /** 把本帧累积批次并入既有 state。 */
  readonly reduce: (prev: S, batch: ReadonlyArray<Item>) => S;
  /** 见 `CoinFeedOptions.graceMs`；默认 0。 */
  readonly graceMs?: number | undefined;
  /** 见 `CoinFeedOptions.freshness`。 */
  readonly freshness?: ((coin: string) => FreshnessSource) | undefined;
}

export function defineCoinFeed<Msg, S>(spec: LatestCoinFeedSpec<Msg, S>): CoinFeed<S>;
export function defineCoinFeed<Item, S>(spec: AppendCoinFeedSpec<Item, S>): CoinFeed<S>;
export function defineCoinFeed<S>(
  spec: LatestCoinFeedSpec<unknown, S> | AppendCoinFeedSpec<unknown, S>,
): CoinFeed<S> {
  return new CoinFeed<S>({
    initial: spec.initial,
    graceMs: spec.graceMs,
    freshness: spec.freshness,
    stateAfterClose: spec.mode === "latest" ? spec.stateAfterClose : undefined,
    open: (coin, store, received, display) => {
      let active = true;
      if (spec.mode === "append") {
        const { reduce } = spec;
        const raf = createRafAppend<unknown>((batch) => {
          received.setState((prev) => reduce(prev, batch));
          if (display.isActive()) store.setState(received.getState(), true);
        });
        const offDisplay = display.subscribe(() => {
          if (display.isActive()) store.setState(received.getState(), true);
        });
        const off = spec.subscribe(coin, (items) => {
          if (!active) return;
          raf.push(items);
        });
        return () => {
          active = false;
          off();
          offDisplay();
          raf.cancel();
        };
      }
      const { reduce } = spec;
      const raf = createRafLatest<S>((snapshot) => {
        store.setState(snapshot);
      });
      const offDisplay = display.subscribe(() => {
        if (display.isActive()) raf.push(received.getState());
        else raf.cancel();
      });
      const off = spec.subscribe(coin, (msg) => {
        if (!active) return;
        const snapshot = reduce(msg, received.getState());
        received.setState(snapshot);
        if (display.isActive()) raf.push(snapshot);
      });
      return () => {
        active = false;
        off();
        offDisplay();
        raf.cancel();
      };
    },
  });
}
