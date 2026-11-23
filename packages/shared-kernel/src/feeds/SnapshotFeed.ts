/**
 * SnapshotFeed — 单 channel **全量快照** feed 的中立原语（ADR-0015 ②层）。
 *
 * 与 `CoinFeed`（per-key 注册表）相对：这一类 channel 一条订阅就覆盖全局，每次推送即整份
 * 快照（allMids 的全市场 map、spotAssetCtxs 的全市场 ctx 数组）。机制三件套与 `CoinFeed`
 * 同源——rAF latest-wins 合帧、retain/release refcount、display 需求闸——只是 key 维度退化成一个。
 *
 * 生命周期：首个 `retain()` 才开订阅，末个 release 退订并取消未 flush 的帧，但**保留最后一份
 * 快照**。快照语义下旧的那份自身自洽、重订阅一个往返内即被覆盖；擦掉的代价是回屏瞬间整块
 * 退回骨架（`MidsFeed` 早年踩过这个坑，注释留在那边）。
 *
 * 🔴 `received` / `store` 两层不是冗余：
 * - `received` 是接收层即时值，`display:false` 的业务持有者（不渲染、但要读最新值）看它；
 * - `store` 是展示视图，UI 经 `useStore(feed.store, selector)` 订阅：有展示消费者时读合帧层，
 *   只剩 `display:false` 持有者时读接收层（见 {@link createFeedView}）。
 * 展示需求归零时只停合帧层的刷新，订阅本身由 refcount 决定，两根轴分开。
 */
import { createStore, type StoreApi } from "zustand/vanilla";

import type { Unsubscribe } from "../hl-acl";
import { createFeedView, type FeedView } from "./feedView";
import { ALWAYS_FRESH, type FreshnessSource } from "./freshness";
import { createRafLatest } from "./rafLatest";

export interface SnapshotFeedSpec<Msg, S> {
  /** 初始 state；也是「还没收到任何一帧」的对外形态。 */
  readonly initial: () => S;
  /**
   * 末个 release 后把 state 擦回 `initial`，默认 `false`（保留最后一帧）。
   *
   * 什么时候要开：**消费方把「有没有数据」当语义**的 feed。allMids 那种参考价留着无害
   * （旧值自洽、重订阅一个往返即覆盖），但 `spotAssetCtxs` ~15s 一帧——是 allMids 的 3 倍
   * 陈旧窗口，且市场列表的空态本身被当成「还没到」在用（回屏的滚动位置恢复以此为前提）。
   */
  readonly resetOnRelease?: boolean;
  /** 接线：收 push 回调，返回退订。首个 retain 时调用一次。 */
  readonly subscribe: (push: (msg: Msg) => void) => Unsubscribe;
  /** 由最新一帧算出**整个** state（replace 语义，不与旧 state 合并）。 */
  readonly reduce: (msg: Msg) => S;
  /**
   * 底层 raw channel 的新鲜度源——transport 对订阅 key 的 `freshnessOf`（ADR-0324）。
   * 缺省 {@link ALWAYS_FRESH}，生产装配必传。
   */
  readonly freshness?: FreshnessSource | undefined;
}

export class SnapshotFeed<Msg, S> {
  /** 接收层即时 state，不受展示合帧影响。 */
  readonly received: StoreApi<S>;
  /** 展示视图；UI 订阅这一份。 */
  readonly store: FeedView<S>;
  /** 数据新鲜度（ADR-0324 决定 1）；与 store 分开发布，state 形状不变。 */
  readonly freshness: FreshnessSource;
  /** 展示层合帧 state。 */
  private readonly displayed: StoreApi<S>;
  private readonly alignDisplayed: () => void;

  private readonly spec: SnapshotFeedSpec<Msg, S>;
  private readonly raf;
  private refs = 0;
  private displayRefs = 0;
  /** 订阅代次：退订后迟到的回调靠它识别并丢弃（不靠清空 state）。 */
  private generation: object | undefined;
  private off: Unsubscribe | undefined;

  constructor(spec: SnapshotFeedSpec<Msg, S>) {
    this.spec = spec;
    this.freshness = spec.freshness ?? ALWAYS_FRESH;
    this.received = createStore<S>(() => spec.initial());
    this.displayed = createStore<S>(() => spec.initial());
    const { view, alignDisplayed } = createFeedView(
      this.displayed,
      this.received,
      () => this.displayRefs > 0,
    );
    this.store = view;
    this.alignDisplayed = alignDisplayed;
    this.raf = createRafLatest<S>((snapshot) => {
      this.displayed.setState(snapshot, true);
    });
  }

  /** 声明使用：首个 retain 接线，返回幂等 release。 */
  retain({ display = true }: { readonly display?: boolean } = {}): Unsubscribe {
    this.refs += 1;
    if (display) this.displayRefs += 1;
    if (this.refs === 1) {
      const generation = {};
      this.generation = generation;
      this.off = this.spec.subscribe((msg) => {
        if (this.generation !== generation) return;
        const snapshot = this.spec.reduce(msg);
        this.received.setState(snapshot, true);
        if (this.displayRefs > 0) this.raf.push(snapshot);
      });
    }
    // 展示需求 0→1（无论线是新接还是一直接着）：同步对齐两层——视图此刻从接收层换回合帧层，
    // 必须是同一份快照，不能等下一帧（否则回屏先闪一帧旧值 / 空态，释放后保留的那份也会倒退）。
    if (display && this.displayRefs === 1) this.alignDisplayed();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.refs -= 1;
      if (display) {
        this.displayRefs -= 1;
        if (this.displayRefs === 0) this.raf.cancel();
      }
      if (this.refs === 0) {
        this.generation = undefined;
        this.off?.();
        this.off = undefined;
        this.raf.cancel();
        if (this.spec.resetOnRelease === true) {
          this.received.setState(this.spec.initial(), true);
          this.displayed.setState(this.spec.initial(), true);
        }
        // 否则 state 留着：快照语义下旧的那份自身自洽，重订阅一个往返内就被覆盖。
      }
    };
  }
}
