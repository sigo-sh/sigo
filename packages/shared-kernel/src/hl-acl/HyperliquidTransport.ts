/**
 * HyperliquidTransport — 跨 context 共享的 WS 订阅 refcount/fan-out 层（Shared Kernel）。
 *
 * 职责（ADR-0008）：单连接之上做「同一逻辑 channel 的多订阅者复用一份底层订阅」。
 * **零领域整形**——原始 payload 原样 fan-out 给各 handler，解码留各 context 自理。
 *
 * 断线重连分两段：**已确认**的订阅由 SDK 的 `WebSocketTransport` 内部 resubscribe（nktkas），
 * 本层的 refcount 订阅跨重连保持有效；**首订未 ack 时断线**被 SDK 拒收、不会自动重订，由本层
 * 保留 channel state 并对全部 handler 退避重 open（SIGLA-1115）——消费者无需各写一份重订，
 * 同 key 的其它消费者也不会被丢在作废的 state 里。判据见 {@link isTransientSubscriptionFailure}。
 *
 * **已确认**订阅也可能被 SDK 丢弃：重连后的重订被拒 / 超时（SDK 默认 10s）、连接永久终止。SDK 只经
 * `options.onError` 通知一次，随后移除 listener、不再投递任何帧——不接这条信号，channel 就停在 `open`
 * 却再也收不到帧，同一 socket 上其它 channel 照推（SIGLA-1441 实测）。故 `open` 必须把本层给的
 * {@link SubscriptionLossOptions} 原样转给 SDK；丢失后本层通知全部 errorHandler 并按同一退避重 open。
 *
 * **新鲜度**（ADR-0324 决定 1 / 2）：本层还记每条 raw channel key 的活性——周期 channel 按
 * {@link channelCadence} 计末帧超时，叠加注入的连接态与非瞬时失效，经 {@link HyperliquidTransport.freshnessOf}
 * 发布三态 {@link FeedFreshness}。这是机制不是领域整形：只看「帧到没到、线通不通」，不看帧里是什么。
 * 别的 key 的帧在结构上续不了本 key 的命。
 *
 * **订阅配额**（ADR-0324 决定 5）：本层计数总订阅数与 user-specific 订阅涉及的 unique user，新 key 会越限时
 * 不开底层订阅而**挂起**（`parked`：保留 handlers、不计名额、该 key 置 `lost`），以
 * {@link SubscriptionQuotaExceeded} 回 errorHandler、经 `onQuotaExceeded` 上报一次（同 key 去重，订阅成功后
 * 再越限会重报）。名额腾出时按「前台先、后台（`background`）后，各自先来先放」放行并真正订阅；
 * 后台订阅只申请到 `maxUsers − 1` 个 unique user，给前台（自身账户）恒留一个 user 名额。上限默认取文档值（每 IP：1000 订阅 / 10 unique user，
 * <https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits>），
 * 不为多标签页打折：SIG-61 在 testnet 拿不到任何越限行为（`docs/spikes/hl-ws-cadence-quota/FINDINGS.md` §2a）。
 * 名额跟着 channel state 走：SDK 退订确认、state 删除时才释放（退订释放时机 testnet 观测不到，按保守做法）。
 */
import type { FeedFreshness, FreshnessSource } from "../feeds/freshness";
import {
  channelCadence,
  channelTypeOfKey,
  channelUserOfKey,
  staleAfterMs,
  type ChannelCadence,
} from "./channelCadence";
import type { HyperliquidConnectionStatusSource } from "./HyperliquidConnectionStatus";
import {
  isPermanentConnectionTermination,
  isTransientSubscriptionFailure,
} from "./subscriptionFailure";
import { wsTap } from "./wsTap";

export interface RawSubscription {
  unsubscribe(): Promise<void>;
}

export type RawHandler = (raw: unknown) => void;
export type RawErrorHandler = (error: unknown) => void;
export type Unsubscribe = () => void;

export interface RawLease {
  release(): Promise<void>;
}

/**
 * 交给 SDK 订阅方法第三参的 options（形状即 SDK `SubscriptionOptions` 的子集）。
 * `onError` = SDK 丢弃了**已确认**的订阅；确认前的失败仍走 open promise 的 reject。
 */
export interface SubscriptionLossOptions {
  readonly onError: RawErrorHandler;
}

/**
 * 打开一份底层 SDK 订阅；`emit` 把原始 payload 交回本 transport 做 fan-out。
 *
 * 🔴 `options` 必须原样转给 SDK（`client.spotState({ user }, emit, options)`）：漏转 = 重连后重订失败时
 * 这条 channel 静默变僵尸（SIGLA-1441）。
 */
export type OpenSubscription = (
  emit: RawHandler,
  options: SubscriptionLossOptions,
) => Promise<RawSubscription>;

interface ChannelState {
  readonly handlers: Set<RawHandler>;
  readonly errorHandlers: Set<RawErrorHandler>;
  open: OpenSubscription;
  /** `parked` = 被配额挂起：不开底层订阅、不计名额，名额腾出时转 idle 并打开。 */
  phase: "idle" | "opening" | "open" | "closing" | "parked";
  /** 全部消费者都是可让位的后台订阅（任一前台消费者加入即转前台，不再降回）。 */
  background: boolean;
  /** 挂起原因；新加入挂起 key 的消费者同样收到它。 */
  parkedError: SubscriptionQuotaExceeded | undefined;
  generation: number;
  sub: RawSubscription | undefined;
  openingPromise: Promise<RawSubscription> | undefined;
  closingPromise: Promise<void> | undefined;
  /** 断线拒收后的退避重 open；排着时 phase 为 idle。 */
  reopenTimer: ReturnType<typeof setTimeout> | undefined;
  /** 连续断线拒收次数；任何一次 open 成功即归零。 */
  reopenAttempts: number;
}

/** 每条 key 的新鲜度记录；随 channel state 建，channel 与订阅者都走了才删。 */
interface FreshnessRecord {
  readonly cadence: ChannelCadence;
  readonly listeners: Set<() => void>;
  snapshot: FeedFreshness;
  /** 周期 channel 距末帧（或订阅起点）已超 `staleAfterMs`。 */
  timedOut: boolean;
  /**
   * 非瞬时失效（`failChannel(retry=false)`）或被配额挂起。重新订阅成功 / 挂起被放行即清除；
   * 失效时手里还拿着订阅的消费者全部退订、或挂起 key 的末个消费者退订也清除（没人订阅时为 `stale`）。
   */
  lost: boolean;
  /** 订阅已失效、正等退避重订（`failChannel(retry=true)`）；重订 ack 才清除。线断了不等计时器。 */
  interrupted: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/** 本地订阅配额上限；缺省取 HL 文档的每 IP 值（{@link DEFAULT_SUBSCRIPTION_QUOTA}）。 */
export interface SubscriptionQuota {
  /** 总订阅数上限（不同 key 的底层订阅数）。 */
  readonly maxSubscriptions?: number | undefined;
  /** user-specific 订阅涉及的 unique user 上限。 */
  readonly maxUsers?: number | undefined;
}

/** HL 文档的每 IP 上限：「Maximum of 1000 websocket subscriptions」「Maximum of 10 unique users」。 */
export const DEFAULT_SUBSCRIPTION_QUOTA = { maxSubscriptions: 1_000, maxUsers: 10 } as const;

/**
 * 新订阅会越过本地配额而被挂起（ADR-0324 决定 5）。不开底层订阅；该 key 置 `lost`，名额腾出后由
 * transport 放行并真正订阅（消费者无需重订）。
 */
export class SubscriptionQuotaExceeded extends Error {
  override readonly name = "SubscriptionQuotaExceeded";
  readonly key: string;
  readonly quota: "subscriptions" | "users";
  readonly limit: number;
  /** 被挂起时该配额的当前占用（订阅数 / unique user 数）。 */
  readonly inUse: number;
  /** 该 key 计入配额的 user（小写）；非 user-specific channel 为 `undefined`。 */
  readonly user: string | undefined;

  constructor(key: string, quota: "subscriptions" | "users", limit: number, inUse: number = limit) {
    super(`HL WS subscription quota exceeded (${quota} ${inUse}/${limit}): ${key}`);
    this.key = key;
    this.quota = quota;
    this.limit = limit;
    this.inUse = inUse;
    this.user = channelUserOfKey(key);
  }

  /** 壳错误上报通道用的结构化上下文：哪个 key / user、哪条配额、当前计数与上限。 */
  toLogContext(): {
    readonly key: string;
    readonly user: string | undefined;
    readonly quota: "subscriptions" | "users";
    readonly inUse: number;
    readonly limit: number;
  } {
    return {
      key: this.key,
      user: this.user,
      quota: this.quota,
      inUse: this.inUse,
      limit: this.limit,
    };
  }
}

/** {@link HyperliquidTransport.shared} 的可选项。 */
export interface SharedSubscriptionOptions {
  /**
   * 可让位的后台订阅（如 vaults 观察的他人地址）：unique user 只申请到 `maxUsers − 1`，给前台（自身账户）
   * 留一个名额；挂起后放行顺序排在前台之后。同 key 有任一前台消费者即按前台算。
   */
  readonly background?: boolean | undefined;
}

export interface HyperliquidTransportOptions {
  /** 这条 WS 的连接态；不注入视为恒 `online`（测试 / 只关心 fan-out 的调用方）。 */
  readonly connection?: HyperliquidConnectionStatusSource | undefined;
  /** 本地订阅配额；缺省取文档值。 */
  readonly quota?: SubscriptionQuota | undefined;
  /** 壳的错误上报通道：配额拒绝时调用，同 key 只报一次。 */
  readonly onQuotaExceeded?: ((error: SubscriptionQuotaExceeded) => void) | undefined;
}

/** 断线拒收后重 open 的退避基数与上限（逐次翻倍）。 */
const REOPEN_BASE_MS = 1_000;
const REOPEN_MAX_MS = 30_000;

export class HyperliquidTransport {
  private readonly channels = new Map<string, ChannelState>();
  private readonly freshness = new Map<string, FreshnessRecord>();
  private readonly connection: HyperliquidConnectionStatusSource | undefined;
  private readonly maxSubscriptions: number;
  private readonly maxUsers: number;
  private readonly onQuotaExceeded: ((error: SubscriptionQuotaExceeded) => void) | undefined;
  /** 已上报过配额挂起的 key（同 key 去重；该 key 订阅成功即删，之后再越限重报）。 */
  private readonly reportedQuotaKeys = new Set<string>();

  constructor(options: HyperliquidTransportOptions = {}) {
    this.connection = options.connection;
    this.maxSubscriptions =
      options.quota?.maxSubscriptions ?? DEFAULT_SUBSCRIPTION_QUOTA.maxSubscriptions;
    this.maxUsers = options.quota?.maxUsers ?? DEFAULT_SUBSCRIPTION_QUOTA.maxUsers;
    this.onQuotaExceeded = options.onQuotaExceeded;
    // transport 与连接态同寿（同一个 realtime runtime 建、同一个 close 收），不单独退订。
    this.connection?.subscribe(() => {
      for (const key of [...this.freshness.keys()]) this.refreshFreshness(key);
    });
  }

  /**
   * 该 raw channel key 的新鲜度（ADR-0324）。同一 key 被多个 context 消费时只有这一个真相。
   * key 当前没人订阅时为 `stale`（连接离线时 `lost`）；返回的句柄跨订阅周期有效。
   */
  freshnessOf(key: string): FreshnessSource {
    return {
      getSnapshot: () => this.freshness.get(key)?.snapshot ?? this.deriveFreshness(key, undefined),
      subscribe: (listener) => {
        const record = this.freshnessRecord(key);
        record.listeners.add(listener);
        return () => {
          record.listeners.delete(listener);
          this.dropFreshnessIfIdle(key, record);
        };
      },
    };
  }

  /**
   * 共享订阅：同一 `key` 的多个 handler 复用一份底层订阅（refcount）。
   * 首个订阅者用 `open` 打开；末个退订时关闭。返回幂等的 unsubscribe。
   *
   * 新 key 会越过订阅配额时挂起（不开订阅、handlers 照留）：`errorHandler` 在下一个微任务收到
   * {@link SubscriptionQuotaExceeded}（调用方此时已拿到 unsubscribe；先退订则不再回调），该 key 置 `lost`；
   * 名额腾出后自动打开，帧照常投递给这里的 handler。加入已挂起 key 的消费者同样挂起、同样收到该错误。
   */
  shared(
    key: string,
    open: OpenSubscription,
    handler: RawHandler,
    errorHandler?: RawErrorHandler,
    options: SharedSubscriptionOptions = {},
  ): Unsubscribe {
    const background = options.background === true;
    let state = this.channels.get(key);
    if (!state) {
      state = {
        handlers: new Set(),
        errorHandlers: new Set(),
        open,
        phase: "idle",
        background,
        parkedError: undefined,
        generation: 0,
        sub: undefined,
        openingPromise: undefined,
        closingPromise: undefined,
        reopenTimer: undefined,
        reopenAttempts: 0,
      };
      this.channels.set(key, state);
      const rejection = this.quotaRejection(key, background);
      if (rejection === undefined) {
        this.startFreshnessCycle(key);
      } else {
        this.park(key, state, rejection);
      }
    } else if (!background && state.background) {
      // 前台消费者加入后台 key：升为前台，挂起中的按前台口径重新排队。
      state.background = false;
      if (state.phase === "parked") this.admitParked();
    }
    // closing 期间到达的新 consumer 会在旧 unsubscribe 完成后用最新 open 重开，杜绝同 key
    // subscribe/unsubscribe 在线路上交叉，把新一代订阅误关掉。
    const owner = state;
    owner.open = open;
    owner.handlers.add(handler);
    if (errorHandler) owner.errorHandlers.add(errorHandler);

    let removed = false;
    const parkedError = owner.phase === "parked" ? owner.parkedError : undefined;
    if (parkedError !== undefined && errorHandler !== undefined) {
      queueMicrotask(() => {
        if (!removed) errorHandler(parkedError);
      });
    }
    this.ensureOpen(key, owner);

    return () => {
      if (removed) return;
      removed = true;
      owner.handlers.delete(handler);
      if (errorHandler) owner.errorHandlers.delete(errorHandler);
      if (owner.handlers.size > 0) return;
      if (this.channels.get(key) === owner) {
        this.ensureClosed(key, owner);
      } else if (!this.channels.has(key)) {
        // 该 state 已因非瞬时失效被删：手里还拿着它的消费者全部退订，失效记录随之收摊。
        this.forgetLost(key);
      }
    };
  }

  /** 末消费者等待SDK退订确认；不同 wire key 切换也能复用同一关闭屏障。 */
  sharedLease(
    key: string,
    open: OpenSubscription,
    handler: RawHandler,
    errorHandler?: RawErrorHandler,
  ): RawLease {
    const release = this.shared(key, open, handler, errorHandler);
    const state = this.channels.get(key);
    let released: Promise<void> | undefined;
    return {
      release: () => {
        if (released !== undefined) return released;
        release();
        released =
          state === undefined || state.handlers.size > 0
            ? Promise.resolve()
            : this.waitForClose(state);
        return released;
      },
    };
  }

  /**
   * `key` 占名额会越过哪条配额；不越限为 `undefined`。名额按其余未挂起的 channel state（含关闭中）计；
   * 后台订阅的 unique user 上限是 `maxUsers − 1`（给前台留一个）。
   */
  private quotaRejection(key: string, background: boolean): SubscriptionQuotaExceeded | undefined {
    let subscriptions = 0;
    const users = new Set<string>();
    for (const [existing, state] of this.channels) {
      if (existing === key || state.phase === "parked") continue;
      subscriptions += 1;
      const existingUser = channelUserOfKey(existing);
      if (existingUser !== undefined) users.add(existingUser);
    }
    if (subscriptions >= this.maxSubscriptions) {
      return new SubscriptionQuotaExceeded(
        key,
        "subscriptions",
        this.maxSubscriptions,
        subscriptions,
      );
    }
    const user = channelUserOfKey(key);
    if (user === undefined || users.has(user)) return undefined;
    const maxUsers = background ? this.maxUsers - 1 : this.maxUsers;
    if (users.size < maxUsers) return undefined;
    return new SubscriptionQuotaExceeded(key, "users", maxUsers, users.size);
  }

  /** 配额挂起：不开订阅、key 置 `lost`、上报一次（errorHandler 由 {@link shared} 在微任务里回）。 */
  private park(key: string, state: ChannelState, error: SubscriptionQuotaExceeded): void {
    state.phase = "parked";
    state.parkedError = error;
    const record = this.freshnessRecord(key);
    clearTimeout(record.timer);
    record.timer = undefined;
    record.lost = true;
    this.refreshFreshness(key);
    if (!this.reportedQuotaKeys.has(key)) {
      this.reportedQuotaKeys.add(key);
      this.onQuotaExceeded?.(error);
    }
  }

  /** 名额可能腾出：按「前台先、后台后，各自先来先放」放行挂起的 key 并打开。 */
  private admitParked(): void {
    const parked = [...this.channels].filter(([, state]) => state.phase === "parked");
    const ordered = [
      ...parked.filter(([, state]) => !state.background),
      ...parked.filter(([, state]) => state.background),
    ];
    for (const [key, state] of ordered) {
      if (this.channels.get(key) !== state || state.phase !== "parked") continue;
      if (this.quotaRejection(key, state.background) !== undefined) continue;
      state.phase = "idle";
      state.parkedError = undefined;
      this.startFreshnessCycle(key);
      this.ensureOpen(key, state);
    }
  }

  /** 新一轮订阅：清掉上一轮的失效 / 超时，计时从订阅起点算（首帧迟迟不到同样会转 stale）。 */
  private startFreshnessCycle(key: string): void {
    const record = this.freshnessRecord(key);
    record.lost = false;
    record.timedOut = false;
    record.interrupted = false;
    this.armStaleTimer(key, record);
    this.refreshFreshness(key);
  }

  /** 已没有消费者拿着失效 / 挂起的订阅：清 `lost`（转 `stale`），无人在看即回收记录。 */
  private forgetLost(key: string): void {
    const record = this.freshness.get(key);
    if (record === undefined) return;
    record.lost = false;
    this.refreshFreshness(key);
    this.dropFreshnessIfIdle(key, record);
  }

  private async waitForClose(state: ChannelState): Promise<void> {
    if (state.phase === "opening") await state.openingPromise;
    await state.closingPromise;
  }

  /** 当前有消费者且占名额的 channel 数（含断线拒收后等退避重 open 的，不含配额挂起的；健康度 / 测试用）。 */
  activeChannelCount(): number {
    return [...this.channels.values()].filter(
      (state) => state.handlers.size > 0 && state.phase !== "parked",
    ).length;
  }

  private ensureOpen(key: string, state: ChannelState): void {
    if (state.phase !== "idle" || state.handlers.size === 0) return;

    // 退避中有人触发 open（新 consumer 加入）：立即开，作废排着的那次。
    this.cancelReopen(state);
    state.phase = "opening";
    const generation = ++state.generation;
    const emit: RawHandler = (raw) => {
      if (state.generation !== generation || state.phase === "closing") return;
      wsTap.record(key, raw); // dev tooling：默认关闭，关闭时仅一次布尔判断
      this.markFrame(key);
      // 快照 handlers 再 fan-out：避免 handler 内部退订改动集合导致迭代异常
      for (const currentHandler of [...state.handlers]) currentHandler(raw);
    };

    /**
     * SDK 丢弃已确认订阅：它已自行移除 listener 与订阅记录，本层不再对它发 unsubscribe。
     * 只认当代且仍 open 的订阅——旧代迟到 / 关闭中的信号丢弃。连接被永久终止时不重试（重订只会
     * 换来同一个错）；其余（重连后重订被拒 / 超时）退避重订。丢失只随 socket 重连发生，重订节奏受
     * 重连节奏约束，故 ack 即清零退避计数不会形成热循环。
     */
    const onLost: RawErrorHandler = (error) => {
      if (state.generation !== generation || state.phase !== "open") return;
      state.sub = undefined;
      ++state.generation; // 作废本代：万一 SDK 还有残帧也不再投递。
      this.failChannel(key, state, error, !isPermanentConnectionTermination(error));
    };

    state.closingPromise = undefined;
    state.openingPromise = state.open(emit, { onError: onLost });
    void state.openingPromise.then(
      (sub) => {
        if (state.generation !== generation) {
          void sub.unsubscribe();
          return;
        }
        state.sub = sub;
        state.phase = "open";
        state.reopenAttempts = 0;
        this.reportedQuotaKeys.delete(key);
        const record = this.freshness.get(key);
        if (record !== undefined) record.interrupted = false;
        this.refreshFreshness(key);
        this.ensureClosed(key, state);
      },
      (error: unknown) => {
        if (state.generation !== generation) return;
        // 断线拒收：保留 state（handlers 不丢）并排退避重 open。其余拒收（显式拒收 / 限额 /
        // 永久断开 / 超时）对死订阅重订只会换来同一个错（SIGLA-702），删 state 交消费者处置。
        this.failChannel(key, state, error, isTransientSubscriptionFailure(error));
      },
    );
  }

  private ensureClosed(key: string, state: ChannelState): void {
    if (state.handlers.size > 0) return;
    // open 仍 pending：等其 resolve 后再走同一关闭路径；期间新 consumer 可直接复用这次 open。
    if (state.phase === "opening" || state.phase === "closing") return;
    if (state.phase === "parked") {
      // 挂起 key 的末个消费者走了：连同失效记录一起收摊（没人订阅时不再报 lost）。
      if (this.channels.get(key) !== state) return;
      const record = this.freshness.get(key);
      if (record !== undefined) record.lost = false;
      this.deleteChannel(key);
      return;
    }
    if (state.phase === "idle") {
      this.cancelReopen(state);
      if (this.channels.get(key) === state) this.deleteChannel(key);
      return;
    }

    const sub = state.sub;
    state.sub = undefined;
    state.phase = "closing";
    ++state.generation; // 关闭中的旧帧不准投递给可能刚加入的新一代 consumer。
    state.closingPromise = sub === undefined ? Promise.resolve() : sub.unsubscribe();
    const close = state.closingPromise.catch((error: unknown) => {
      for (const onError of [...state.errorHandlers]) onError(error);
    });
    void close.then(() => {
      if (this.channels.get(key) !== state) return;
      state.phase = "idle";
      if (state.handlers.size === 0) {
        this.deleteChannel(key);
      } else {
        this.ensureOpen(key, state);
      }
    });
  }

  /**
   * channel 失效（首订被拒 / 已确认订阅丢失）：回到 idle，`retry` 且仍有消费者则退避重 open，
   * 否则把该 key 置 `lost` 并删 state 交消费者处置（ADR-0324 决定 2：失效不再静默）。先定 state
   * 去留与新鲜度再 fan-out：errorHandler 里同步退订 / 重订、读新鲜度都落在确定的状态上。
   */
  private failChannel(key: string, state: ChannelState, error: unknown, retry: boolean): void {
    state.phase = "idle";
    if (retry && state.handlers.size > 0) {
      this.scheduleReopen(key, state);
      const record = this.freshness.get(key);
      if (record !== undefined) record.interrupted = true;
      this.refreshFreshness(key);
    } else if (this.channels.get(key) === state) {
      // 只有非瞬时失效才置 lost；瞬时失效但已没人订阅只是收摊，不留失效记录。
      const record = this.freshness.get(key);
      if (record !== undefined && !retry) {
        record.lost = true;
        this.refreshFreshness(key);
      }
      this.deleteChannel(key);
    }
    for (const onError of [...state.errorHandlers]) onError(error);
  }

  private scheduleReopen(key: string, state: ChannelState): void {
    const delayMs = Math.min(REOPEN_BASE_MS * 2 ** state.reopenAttempts, REOPEN_MAX_MS);
    state.reopenAttempts += 1;
    state.reopenTimer = setTimeout(() => {
      state.reopenTimer = undefined;
      if (this.channels.get(key) !== state) return;
      this.ensureOpen(key, state);
    }, delayMs);
  }

  private cancelReopen(state: ChannelState): void {
    clearTimeout(state.reopenTimer);
    state.reopenTimer = undefined;
  }

  private deleteChannel(key: string): void {
    const freed = this.channels.get(key)?.phase !== "parked";
    this.channels.delete(key);
    const record = this.freshness.get(key);
    if (record !== undefined) {
      clearTimeout(record.timer);
      record.timer = undefined;
      this.refreshFreshness(key);
      this.dropFreshnessIfIdle(key, record);
    }
    if (freed) this.admitParked();
  }

  private freshnessRecord(key: string): FreshnessRecord {
    let record = this.freshness.get(key);
    if (record === undefined) {
      record = {
        cadence: channelCadence(channelTypeOfKey(key)),
        listeners: new Set(),
        snapshot: "stale",
        timedOut: false,
        lost: false,
        interrupted: false,
        timer: undefined,
      };
      record.snapshot = this.deriveFreshness(key, record);
      this.freshness.set(key, record);
    }
    return record;
  }

  /**
   * 没 channel 也没新鲜度订阅者即回收；`lost` 记录保留到拿着失效订阅的消费者全部退订（失效不能因没人在看
   * 新鲜度就被忘掉，见 {@link forgetLost}）。
   */
  private dropFreshnessIfIdle(key: string, record: FreshnessRecord): void {
    if (record.listeners.size > 0 || record.lost || this.channels.has(key)) return;
    if (this.freshness.get(key) === record) this.freshness.delete(key);
  }

  /** 帧到达：周期 channel 续时钟。只碰本 key 的记录。 */
  private markFrame(key: string): void {
    const record = this.freshness.get(key);
    if (record === undefined || record.cadence.kind !== "periodic") return;
    record.timedOut = false;
    this.armStaleTimer(key, record);
    this.refreshFreshness(key);
  }

  private armStaleTimer(key: string, record: FreshnessRecord): void {
    const { cadence } = record;
    if (cadence.kind !== "periodic") return;
    clearTimeout(record.timer);
    record.timer = setTimeout(() => {
      record.timer = undefined;
      record.timedOut = true;
      this.refreshFreshness(key);
    }, staleAfterMs(cadence));
  }

  /** ADR-0324 决定 1 的判据表。`lost` 压过一切，其次连接态，最后看 channel 自身。 */
  private deriveFreshness(key: string, record: FreshnessRecord | undefined): FeedFreshness {
    const connection = this.connection?.getSnapshot() ?? "online";
    if (connection === "offline" || record?.lost === true) return "lost";
    if (connection === "reconnecting") return "stale";
    const state = this.channels.get(key);
    if (state === undefined || record === undefined || record.interrupted) return "stale";
    if (record.cadence.kind === "periodic") return record.timedOut ? "stale" : "fresh";
    return state.phase === "open" ? "fresh" : "stale";
  }

  private refreshFreshness(key: string): void {
    const record = this.freshness.get(key);
    if (record === undefined) return;
    const next = this.deriveFreshness(key, record);
    if (next === record.snapshot) return;
    record.snapshot = next;
    for (const listener of [...record.listeners]) listener();
  }
}
