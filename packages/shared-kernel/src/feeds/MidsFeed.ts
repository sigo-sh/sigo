/**
 * MidsFeed — allMids channel 的行情层 store（ADR-0015 ②层 / ADR-0031）。
 *
 * 形态：zustand vanilla store 持整张 mids map（allMids 每次推送即全量 map，零领域整形——
 * 忠实缓存 raw channel，对齐 ADR-0008 transport 哲学），WS 回调经 `createRafLatest` 合帧
 * 写入——一帧内多条推送只触发一次 store 通知；UI 经 `useStore(feed.store, selector)`
 * per-coin 切片订阅，只有自己 coin 的 mid 变化才重渲。切 coin 串台结构性不可能：
 * selector 按新 coin 取值，永远不会把旧 coin 的价格交给新 market 格式化。
 *
 * 生命周期：`retain()` refcount——首个订阅者到达才开 WS 订阅（线缆层复用由 transport
 * refcount 保证，见 ADR-0008），末个离开即退订并取消未 flush 的帧，但**保留最后一份 map**。
 * 曾经在这里清空 map（理由是「避免 re-retain 读到陈价」），代价是回屏瞬间参考价为空、
 * 依赖它做价格格式化的盘口整块退回骨架——与「切页不该转圈」直接冲突。allMids 推的是全量
 * map（非 delta），旧的那份自身自洽，重订阅一个往返内即被覆盖。
 *
 * context-neutral（ADR-0031）：map 含全市场 key（perps 裸 coin / spot `@{index}` /
 * outcome 编码 key）；各 context 按自己的 key 取值，**无需任何 filter**——这正是
 * 「下沉机制不下沉状态」：共享一个零知识机制类，各 context 各持一个实例（per-context
 * mid freshness，守 ADR-0008）。
 */
import type { StoreApi } from "zustand/vanilla";

import type { Unsubscribe } from "../hl-acl";
import type { FeedView } from "./feedView";
import type { FreshnessSource } from "./freshness";
import { SnapshotFeed } from "./SnapshotFeed";

export type AllMids = Readonly<Record<string, string>>;

export interface MidsState {
  readonly mids: AllMids;
}

export type SubscribeAllMids = (cb: (mids: AllMids) => void) => Unsubscribe;

/**
 * 机制（合帧 / refcount / display 闸 / 停机保留最后一帧）全部归 {@link SnapshotFeed}；
 * 本类只做 allMids 这一条 channel 的装配，外部接口（`store` / `received` / `retain`）不变。
 */
export class MidsFeed {
  readonly received: StoreApi<MidsState>;
  readonly store: FeedView<MidsState>;
  /** allMids 这条 raw channel 的新鲜度（~5s 周期，transport 按 key 计时；ADR-0324）。 */
  readonly freshness: FreshnessSource;

  private readonly feed: SnapshotFeed<AllMids, MidsState>;

  /** `freshness` 传 transport 对 allMids 订阅 key 的 `freshnessOf`；缺省恒 `fresh`（单测用）。 */
  constructor(subscribeAllMids: SubscribeAllMids, freshness?: FreshnessSource) {
    this.feed = new SnapshotFeed<AllMids, MidsState>({
      initial: () => ({ mids: {} }),
      subscribe: subscribeAllMids,
      reduce: (mids) => ({ mids }),
      freshness,
    });
    this.received = this.feed.received;
    this.store = this.feed.store;
    this.freshness = this.feed.freshness;
  }

  /** 声明使用：首个 retain 开 WS 订阅，返回幂等 release。 */
  retain(options: { readonly display?: boolean } = {}): Unsubscribe {
    return this.feed.retain(options);
  }
}
