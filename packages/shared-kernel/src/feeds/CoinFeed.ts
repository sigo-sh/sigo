/**
 * CoinFeed — per-coin keyed 行情层 store 注册表（ADR-0015 ②层）。
 *
 * 与 `MidsFeed`（allMids 单 channel 全量 map）相对：l2Book / trades / assetCtx
 * 是 per-coin channel——每个 coin 一个独立 zustand vanilla store + 独立 refcount。
 * 「切 coin 串台」由此结构性内化：新 coin = 新 store 从 initial 起步，旧 coin
 * 数据不可能漏给新 market 格式化（旧 hook 里手动重置 state 的防御段随之消失）。
 *
 * 生命周期：`retain(coin)` 首个订阅者到达时经 `open` 接线（WS→合帧→store），
 * 末个离开时 teardown（退订 + 取消挂起帧，由 open 返回的清理函数负责）并按
 * {@link CoinFeedOptions.stateAfterClose} 落 state——默认重置回 initial（防长时间无人订阅后
 * re-retain 读陈数据）。entry 本身不删除（store 引用对 UI 稳定；上限 = 访问过的 coin 数，量级无虞）。
 *
 * 🔴 零引用是**两态**，不是一态（见 {@link CoinFeedOptions.graceMs}）：
 * - `idle`：refs=0 但在宽限期内——订阅不断、state 不擦。窗口内 re-retain 原地续上。
 * - `released`：宽限期到——才退订 + 重置。
 *
 * 这条正是交易页 Perps/Spot 切面闪动的解：切面 = 旧 surface 卸载、新 surface 挂载，
 * 中间那一瞬 refs 掉到 0；按「归零即擦」会把几秒前刚看过的盘口清成骨架。宽限期里
 * 订阅**从未断开**，所以不是「留陈旧快照」，不引入任何过期语义。
 * （`MidsFeed` 早就为同一症状开过特例——它选择释放后保留 map，见该文件注释。）
 */
import { createStore, type StoreApi } from "zustand/vanilla";

import type { Unsubscribe } from "../hl-acl";
import { createFeedView, type FeedView } from "./feedView";
import { ALWAYS_FRESH, type FreshnessSource } from "./freshness";

export interface FeedDisplayDemand {
  readonly isActive: () => boolean;
  readonly subscribe: (listener: () => void) => Unsubscribe;
}

export interface CoinFeedOptions<S> {
  /** 每个 coin entry 的初始 state；teardown 后默认也重置回它（见 `stateAfterClose`）。 */
  readonly initial: () => S;
  /**
   * teardown 后 entry 落成什么，入参是接收层最后一份 state。默认 = 丢弃、重置回 `initial`。
   *
   * 账户维 feed 传入「保留载荷、只摘掉活性位」（ADR-0149）：常驻屏失焦即退订，切回时先有上一份
   * 数，首帧到达再静默替换。公共行情 feed 别开——盘口 / 成交这类高频流，旧快照比骨架更误导。
   * 唯一例外 `activeAssetCtx`（ADR-0153）：保留载荷但标非本次订阅，通用读口仍按缺值处理。
   */
  readonly stateAfterClose?: ((last: S) => S) | undefined;
  /**
   * 首个 retain 时接线：订 WS、经合帧器写 store。
   * 返回的 teardown 必须同时退订 WS 和取消挂起的合帧帧。
   */
  readonly open: (
    coin: string,
    store: StoreApi<S>,
    received: StoreApi<S>,
    display: FeedDisplayDemand,
  ) => Unsubscribe;
  /**
   * refs 归零后到真正 teardown 的宽限期，默认 `0`（立即，即历史行为）。
   *
   * 只给**公共行情** feed 开（{@link PUBLIC_FEED_GRACE_MS}）。账户维度 feed（entry key 含
   * 地址的那些）**不要开**：注销/切账户后还替旧身份挂着订阅，既浪费订阅位也不该发生。
   */
  readonly graceMs?: number | undefined;
  /**
   * 该 coin 底层 raw channel 的新鲜度源——即 transport 对订阅 key 的 `freshnessOf`（ADR-0324：时钟在
   * transport，feed 只转述）。缺省 {@link ALWAYS_FRESH}，生产装配必传。
   */
  readonly freshness?: ((coin: string) => FreshnessSource) | undefined;
}

/**
 * 公共行情 feed 的默认宽限期。
 *
 * 取值依据是「切面/切页的往返」这一真实交互：交易页 Perps↔Spot 来回、进 K 线页再退回，
 * 量级都在秒；10s 足以覆盖，又短到不会替真正离开的用户长挂订阅。
 */
export const PUBLIC_FEED_GRACE_MS = 10_000;

interface Entry<S> {
  readonly store: StoreApi<S>;
  readonly view: FeedView<S>;
  readonly alignDisplayed: () => void;
  readonly received: StoreApi<S>;
  refs: number;
  displayRefs: number;
  readonly displayListeners: Set<() => void>;
  teardown: Unsubscribe | undefined;
  /** 宽限期内待执行的 teardown；re-retain 时撤销。 */
  closeTimer: ReturnType<typeof setTimeout> | undefined;
}

export class CoinFeed<S> {
  private readonly opts: CoinFeedOptions<S>;
  private readonly entries = new Map<string, Entry<S>>();
  /** 按 coin 缓存的新鲜度源：工厂（transport `freshnessOf`）每次返回新句柄，不缓存则 `useSyncExternalStore` 每次 render 重订阅。 */
  private readonly freshnessSources = new Map<string, FreshnessSource>();

  constructor(opts: CoinFeedOptions<S>) {
    this.opts = opts;
  }

  /**
   * 取（惰性建）coin 的展示视图；幂等，render 期可安全调用。
   * 有展示消费者时读合帧层，只剩 `display:false` 持有者时读接收层（见 {@link createFeedView}）。
   */
  storeFor(coin: string): FeedView<S> {
    return this.entry(coin).view;
  }

  /** 接收层即时状态，不受展示合帧影响。与展示共用订阅及生命周期。 */
  receivedFor(coin: string): StoreApi<S> {
    return this.entry(coin).received;
  }

  /**
   * 该 coin 数据的新鲜度（ADR-0324 决定 1）；与 store 分开发布，state 形状不变。
   * 没人 retain 时 transport 判 `stale`（连接离线 `lost`）。
   */
  freshnessFor(coin: string): FreshnessSource {
    const factory = this.opts.freshness;
    if (factory === undefined) return ALWAYS_FRESH;
    let source = this.freshnessSources.get(coin);
    if (source === undefined) {
      source = factory(coin);
      this.freshnessSources.set(coin, source);
    }
    return source;
  }

  /** 声明使用：首个 retain 接线 WS，返回幂等 release。 */
  retain(coin: string, { display = true }: { readonly display?: boolean } = {}): Unsubscribe {
    const entry = this.entry(coin);
    this.cancelPendingClose(entry);
    entry.refs += 1;
    if (display) entry.displayRefs += 1;
    // 宽限期内回来时 refs 同样是 1，但线还接着——只有真没接线才 open。
    const opened = entry.teardown === undefined;
    if (opened) {
      entry.teardown = this.opts.open(coin, entry.store, entry.received, this.displayDemand(entry));
    }
    // open 自己会读一次 isActive，故只在「没走 open」时补通知展示恢复。
    // 展示需求 0→1：先同步对齐两层——视图此刻从接收层换回展示层，必须是同一份快照，不能等下一帧。
    if (!opened && display && entry.displayRefs === 1) {
      entry.alignDisplayed();
      for (const listener of entry.displayListeners) listener();
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      entry.refs -= 1;
      // 展示需求即时生效：宽限期只推迟数据 teardown，不推迟「隐藏即停刷」。
      if (display) {
        entry.displayRefs -= 1;
        if (entry.displayRefs === 0) for (const listener of entry.displayListeners) listener();
      }
      if (entry.refs === 0) this.scheduleClose(entry);
    };
  }

  /** 活跃 entry 原地重建底层数据源；refcount 与 store 引用保持不变。 */
  restart(coin: string): void {
    const entry = this.entries.get(coin);
    if (entry === undefined || entry.refs === 0) return;
    entry.teardown?.();
    entry.store.setState(this.opts.initial(), true);
    entry.received.setState(this.opts.initial(), true);
    entry.teardown = this.opts.open(coin, entry.store, entry.received, this.displayDemand(entry));
  }

  /** 立即结清所有处于宽限期的 entry（穿透宽限期；测试与显式释放用）。 */
  closeIdle(): void {
    for (const entry of this.entries.values()) {
      if (entry.closeTimer === undefined) continue;
      this.cancelPendingClose(entry);
      this.close(entry);
    }
  }

  private scheduleClose(entry: Entry<S>): void {
    const graceMs = this.opts.graceMs ?? 0;
    if (graceMs <= 0) {
      this.close(entry);
      return;
    }
    entry.closeTimer = setTimeout(() => {
      entry.closeTimer = undefined;
      this.close(entry);
    }, graceMs);
  }

  private cancelPendingClose(entry: Entry<S>): void {
    if (entry.closeTimer === undefined) return;
    clearTimeout(entry.closeTimer);
    entry.closeTimer = undefined;
  }

  private close(entry: Entry<S>): void {
    entry.teardown?.();
    entry.teardown = undefined;
    // 以接收层为准：展示层可能因 display 闸落后几帧，两层收敛到同一份。
    const next = this.opts.stateAfterClose?.(entry.received.getState()) ?? this.opts.initial();
    entry.store.setState(next, true);
    entry.received.setState(next, true);
  }

  private displayDemand(entry: Entry<S>): FeedDisplayDemand {
    return {
      isActive: () => entry.displayRefs > 0,
      subscribe: (listener) => {
        entry.displayListeners.add(listener);
        return () => {
          entry.displayListeners.delete(listener);
        };
      },
    };
  }

  private entry(coin: string): Entry<S> {
    let entry = this.entries.get(coin);
    if (!entry) {
      const store = createStore<S>(() => this.opts.initial());
      const received = createStore<S>(() => this.opts.initial());
      const { view, alignDisplayed } = createFeedView(
        store,
        received,
        () => created.displayRefs > 0,
      );
      const created: Entry<S> = {
        store,
        received,
        view,
        alignDisplayed,
        refs: 0,
        displayRefs: 0,
        displayListeners: new Set(),
        teardown: undefined,
        closeTimer: undefined,
      };
      entry = created;
      this.entries.set(coin, entry);
    }
    return entry;
  }
}
