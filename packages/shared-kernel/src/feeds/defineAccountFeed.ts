/**
 * defineAccountFeed — 账户维（entry key = 地址）实时 feed 的声明式装配（ADR-0015 ②层 / ADR-0129 决策 3）。
 *
 * 与 {@link defineCoinFeed}（公共行情，WS 是唯一源）只差一条：账户帧**双源**——WS 是权威、
 * HTTP 只做断流兜底，而两条源的口径可能不同，故必须互斥落地。那整套仪式由本原语内化：
 * 按 transport 的新鲜度接管（ADR-0324）· WS 活时丢弃在途 HTTP · 指数退避 · 连续失败才判错 ·
 * 冷启动立刻首拉 · 写后回读在推帧时跳过 · 同一时刻只跑一份 HTTP。断线拒收的订阅由
 * `HyperliquidTransport` 退避重订（SIGLA-1115），本原语只负责期间的 HTTP 兜底。
 * 调用方只声明 `subscribe` + `load` + `reduce`。
 *
 * 🔴 **状态归原语、载荷归 context**：{@link AccountFeedStatus} 的三个字段是本原语的**输出**，
 * spec 写不到、也就错不了。`reduce` 只管自己的载荷。
 *
 * 🔴 **`reduce` 必须面对 prev**（不提供只收单帧的重载）。「帧缺字段该不该沿用上一帧」「增量批次
 * 怎么并入」都是领域判断，归各 context 的 reduce；kernel 零领域整形（ADR-0008）。`source` 区分
 * 本帧来自 WS 还是 HTTP 快照——同一个载荷类型在两条源下的合并判据往往不同。
 *
 * 🔴 **不开宽限期**：`CoinFeedOptions.graceMs` 在本原语的签名里根本不存在。账户维 feed 在注销 /
 * 切账户后还替旧身份挂着订阅，既浪费订阅位也不该发生（HL 对 user-specific 订阅有「最多 10 个
 * unique user」硬上限）。`CoinFeed` 里那条散文禁令由此成为类型禁令。
 *
 * 两种模式，判别式照 `defineCoinFeed`：
 * - `latest`（缺省）：每帧是一份全量快照（clearinghouseState / openOrders / spotState）。
 * - `append`：追加流（userFills / userFundings）——WS 首帧 `isSnapshot` 是全量、其后是增量，HTTP 兜底
 *   恒为快照；每一批都经 reduce 并入接收层（中间批次不可丢），展示层按 rAF 合帧通知一次。
 *
 * 🔴 **流非 fresh 时到达的帧不构成接管信号**：复合 feed（perp + spot 摘要）的一路断了，另一路照推的帧
 * 夹着断掉那路的旧值。这时不停轮询、不认 WS 为权威；有兜底的 `latest` 帧干脆不落地（HTTP 是此刻的权威，
 * 落地即倒退），`append` 增量照样并入（丢了就再也补不回来），无兜底的 feed 帧照常落地（WS 是唯一源）。
 */
import type { StoreApi } from "zustand/vanilla";

import type { Address } from "../address/Address";
import type { Unsubscribe } from "../hl-acl";
import { CoinFeed, type FeedDisplayDemand } from "./CoinFeed";
import type { FeedView } from "./feedView";
import type { FeedFreshness, FreshnessSource } from "./freshness";
import { createRafLatest } from "./rafLatest";

/** 本帧的来源。WS 推送 = `stream`，HTTP 兜底快照 = `snapshot`。 */
export type FrameSource = "stream" | "snapshot";

/**
 * 原语独占的状态位——调用方只读，不写。
 *
 * `freshness` 转述 transport 对这条 WS channel 的判定（ADR-0324：按 channel 计末帧超时 + 连接态 +
 * 非瞬时失效），不是「订阅没报错」：连接僵死是不报错的。它说的是**推送流**的新鲜度——HTTP 兜底
 * 落地的载荷不会把它抬回 `fresh`。
 */
export interface AccountFeedStatus {
  /** 还没拿到过任何一份载荷，且尚未判错。 */
  readonly isLoading: boolean;
  /** HTTP 兜底连续失败达阈值；任何一帧成功落地即清除。 */
  readonly isError: boolean;
  /** WS 推送流的新鲜度。非 `fresh` ⇒ HTTP 兜底接管；未在订时为 `stale`。 */
  readonly freshness: FeedFreshness;
}

/** HTTP 断流兜底。纯 WS channel（无 HTTP 源）省略整个 `fallback`。 */
export interface AccountFeedFallback<Frame> {
  /** HTTP 快照读。 */
  readonly load: (address: Address) => Promise<Frame>;
  /** 断流期间的轮询节奏。 */
  readonly pollMs: number;
  /** 首次失败后的退避基数，逐次翻倍，上限即 `pollMs`。默认 1s。 */
  readonly retryBaseMs?: number | undefined;
  /**
   * 连续失败到第几次才对外 `isError`。默认 3——与 React Query「重试 3 次才判错」的观感对齐，
   * 一次 429 抖动不该把整屏渲成错误态。
   */
  readonly failuresBeforeError?: number | undefined;
}

/** 两种模式共有的声明。 */
interface AccountFeedSpecBase<Payload> {
  /** 每个地址 entry 的初始载荷（冷启态）。teardown 后**不**重置回它，保留最后一份（ADR-0149）。 */
  readonly initial: () => Payload;
  /**
   * 这条 WS channel 的新鲜度源——即 transport 对该 raw key 的 `freshnessOf`（ADR-0324：时钟在
   * transport，同一 key 被多个 context 消费时只有一个真相）。复合 feed 用 `combineFreshness`。
   */
  readonly freshness: (address: Address) => FreshnessSource;
  /**
   * 订阅被上游拒收时的**诊断**钩子。兜底切换由原语负责、断线重订由 transport 负责，本钩子只用来打日志——
   * kernel 不持有任何 context 的诊断词汇（`[spot] …` 那类前缀归调用方）。
   */
  readonly onStreamError?: ((error: unknown) => void) | undefined;
}

/** 快照语义（缺省）：每帧全量。 */
export interface AccountFeedSpec<Frame, Payload> extends AccountFeedSpecBase<Payload> {
  readonly mode?: "latest" | undefined;
  /**
   * WS 订阅。`onError` 必收——订阅被上游拒收不能静默。断线拒收时 transport 会在同一句柄下
   * 自行退避重订（SIGLA-1115），原语据 `onError` 只切 HTTP 兜底、**不重订**。
   */
  readonly subscribe: (
    address: Address,
    push: (frame: Frame) => void,
    onError: (error: unknown) => void,
  ) => Unsubscribe;
  /** 🔴 见文件头：必须面对 prev，且要按 `source` 分流。 */
  readonly reduce: (prev: Payload, frame: Frame, source: FrameSource) => Payload;
  readonly fallback?: AccountFeedFallback<Frame> | undefined;
}

/** 追加流的一批：WS 首帧 / HTTP 兜底是快照（`isSnapshot`），其余是增量。 */
export interface AccountFeedBatch<Item> {
  readonly items: ReadonlyArray<Item>;
  readonly isSnapshot: boolean;
  readonly source: FrameSource;
}

/** 追加流语义：每一批都必须并入，中间批次不可丢。 */
export interface AppendAccountFeedSpec<Item, Payload> extends AccountFeedSpecBase<Payload> {
  readonly mode: "append";
  /** WS 订阅；`isSnapshot` 由 channel 帧透传（HL 首帧全量、其后增量）。`onError` 必收，同 latest。 */
  readonly subscribe: (
    address: Address,
    push: (items: ReadonlyArray<Item>, isSnapshot: boolean) => void,
    onError: (error: unknown) => void,
  ) => Unsubscribe;
  /** 🔴 必须面对 prev：快照替换还是并集、增量怎么去重，都是领域判断（ADR-0008）。 */
  readonly reduce: (prev: Payload, batch: AccountFeedBatch<Item>) => Payload;
  /** HTTP 兜底读回的是一份快照（落地时 `isSnapshot: true`）。 */
  readonly fallback?: AccountFeedFallback<ReadonlyArray<Item>> | undefined;
}

export interface AccountFeed<S> {
  /** 取（惰性建）该地址的展示 store；幂等，render 期可安全调用。 */
  storeFor(address: Address): FeedView<S>;
  /** 接收层即时状态，不受展示合帧影响（业务持有者读它）。 */
  receivedFor(address: Address): StoreApi<S>;
  /** 声明使用：首个 retain 接线 WS + HTTP 兜底，返回幂等 release。 */
  retain(address: Address, options?: { readonly display?: boolean }): Unsubscribe;
  /**
   * 写后回读：立刻拉一份 HTTP 快照。
   *
   * 🔴 WS 在推帧时**故意不打 HTTP**——两条源口径不同，立刻回读只会把权威值盖成旧数再等 WS 推回来，
   * 用户看到的是一次假跳。没人在订时同样跳过（下一个 retain 本来就会首拉）。
   */
  refresh(address: Address): Promise<void>;
  /** 回读**当前在订的全部地址**。写动作发生在拿不到地址的地方时用它。 */
  refreshAll(): Promise<void>;
}

/** 活跃 entry 的命令面（写后回读用）；open 时登记、teardown 时注销。 */
interface EntryHandle {
  readonly fetchOnce: () => Promise<void>;
  /** WS 在本轮订阅里推过帧且仍 `fresh`：此时 HTTP 回读只会倒退。 */
  readonly isStreamAuthoritative: () => boolean;
}

const DEFAULT_RETRY_BASE_MS = 1_000;
const DEFAULT_FAILURES_BEFORE_ERROR = 3;

/** 把追加流声明归一成「帧 = 一批」的快照形，机制层只写一份。 */
function normalizeAppend<Item, Payload>(
  spec: AppendAccountFeedSpec<Item, Payload>,
): AccountFeedSpec<unknown, Payload> {
  const { fallback } = spec;
  return {
    initial: spec.initial,
    freshness: spec.freshness,
    onStreamError: spec.onStreamError,
    subscribe: (address, push, onError) =>
      spec.subscribe(
        address,
        (items, isSnapshot) => push({ items, isSnapshot, source: "stream" }),
        onError,
      ),
    // 帧只可能是上面 subscribe / load 包出来的那一批。
    reduce: (prev, batch) => spec.reduce(prev, batch as AccountFeedBatch<Item>),
    fallback:
      fallback === undefined
        ? undefined
        : {
            ...fallback,
            load: async (address): Promise<AccountFeedBatch<Item>> => ({
              items: await fallback.load(address),
              isSnapshot: true,
              source: "snapshot",
            }),
          },
  };
}

export function defineAccountFeed<Frame, Payload>(
  spec: AccountFeedSpec<Frame, Payload>,
): AccountFeed<Payload & AccountFeedStatus>;
export function defineAccountFeed<Item, Payload>(
  spec: AppendAccountFeedSpec<Item, Payload>,
): AccountFeed<Payload & AccountFeedStatus>;
export function defineAccountFeed<Payload>(
  input: AccountFeedSpec<unknown, Payload> | AppendAccountFeedSpec<unknown, Payload>,
): AccountFeed<Payload & AccountFeedStatus> {
  type State = Payload & AccountFeedStatus;
  type Frame = unknown;
  const appendMode = input.mode === "append";
  const spec: AccountFeedSpec<Frame, Payload> =
    input.mode === "append" ? normalizeAppend(input) : input;

  const initial = (): State => ({
    ...spec.initial(),
    isLoading: true,
    isError: false,
    freshness: "stale",
  });

  const handles = new Map<string, EntryHandle>();

  const feed = new CoinFeed<State>({
    initial,
    // 退订即断、但不擦载荷（ADR-0149）：数据按地址分 entry，换账户读不到这份；
    // `freshness` 落 stale 是因为线确实断了，`isLoading` 原样——拿到过就不回到「从没拿到」。
    stateAfterClose: (last) => ({ ...last, freshness: "stale" }),
    // 🔴 刻意不透传 graceMs：账户维 feed 不开宽限期（见文件头）。
    open: (key, store, received, display) => open(key as Address, store, received, display),
  });

  function open(
    address: Address,
    store: StoreApi<State>,
    received: StoreApi<State>,
    display: FeedDisplayDemand,
  ): Unsubscribe {
    const { fallback } = spec;
    let closed = false;
    /** 连续失败次数；任何一份快照落地即归零。 */
    let failures = 0;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    let pending: Promise<void> | undefined;
    /**
     * 本轮订阅是否收到过 WS 帧。冷启动时 transport 已判 `fresh`（首帧还在路上），这时 HTTP 首拉
     * 是屏上唯一的数，不能因「fresh」被丢弃。
     */
    let streamed = false;
    const isStreamAuthoritative = (): boolean =>
      streamed && received.getState().freshness === "fresh";

    const raf = createRafLatest<State>((snapshot) => {
      store.setState(snapshot, true);
    });

    /** 载荷经 reduce 落地 + 状态位由原语覆写，一次写进 received，展示侧按需合帧。 */
    const publish = (
      frame: Frame,
      source: FrameSource,
      status: Partial<AccountFeedStatus>,
    ): void => {
      const prev = received.getState();
      const next = {
        ...prev,
        ...spec.reduce(prev, frame, source),
        ...status,
      };
      received.setState(next, true);
      if (display.isActive()) raf.push(next);
    };

    /** 只动状态位（判错 / 断流），不碰载荷。 */
    const publishStatus = (status: Partial<AccountFeedStatus>): void => {
      const next = { ...received.getState(), ...status };
      received.setState(next, true);
      if (display.isActive()) raf.push(next);
    };

    const offDisplay = display.subscribe(() => {
      if (display.isActive()) raf.push(received.getState());
      else raf.cancel();
    });

    const stopPoll = (): void => {
      clearTimeout(pollTimer);
      pollTimer = undefined;
    };
    const schedulePoll = (delayMs: number): void => {
      stopPoll();
      pollTimer = setTimeout(() => {
        void fetchOnce().catch(() => undefined);
      }, delayMs);
    };

    const load = async (): Promise<void> => {
      if (fallback === undefined) return;
      try {
        const frame = await fallback.load(address);
        if (closed) return;
        failures = 0;
        // WS 已经接管 ⇒ 丢弃这份 HTTP 结果（口径不同，落地即倒退），轮询随之停摆。
        if (!isStreamAuthoritative()) {
          publish(frame, "snapshot", { isLoading: false, isError: false });
          schedulePoll(fallback.pollMs);
        }
      } catch (error) {
        if (closed) throw error;
        failures += 1;
        const threshold = fallback.failuresBeforeError ?? DEFAULT_FAILURES_BEFORE_ERROR;
        if (failures >= threshold) publishStatus({ isLoading: false, isError: true });
        const base = fallback.retryBaseMs ?? DEFAULT_RETRY_BASE_MS;
        schedulePoll(Math.min(base * 2 ** (failures - 1), fallback.pollMs));
        throw error;
      }
    };

    /** 同一时刻只跑一份 HTTP；并发调用共享同一个 promise（失败照常 reject 给调用方）。 */
    const fetchOnce = (): Promise<void> => {
      if (closed) return Promise.resolve();
      if (pending === undefined) {
        const started = load();
        pending = started;
        void started
          .catch(() => undefined)
          .then(() => {
            if (pending === started) pending = undefined;
          });
      }
      return pending;
    };

    // 句柄惰性求值，先取不依赖订阅时序；监听在 `subscribe` 之后挂（那时该 key 才有记录）。
    const freshness = spec.freshness(address);

    const onFrame = (frame: Frame): void => {
      if (closed) return;
      // transport 先记帧再 fan-out，此刻读到的已是本帧之后的新鲜度。
      const now = freshness.getSnapshot();
      if (now !== "fresh") {
        // 🔴 流整体非 fresh 时的帧不构成接管信号（见文件头）：不停轮询、不认 WS 为权威。
        // 有兜底的快照帧让位 HTTP；追加流增量与无兜底的帧照常落地。
        if (fallback !== undefined && !appendMode) return;
        publish(frame, "stream", { isLoading: false });
        return;
      }
      // WS 活着就别让 HTTP 插一脚：两条源口径不同，同时开会让数字周期性假跳。
      stopPoll();
      streamed = true;
      failures = 0;
      publish(frame, "stream", { isLoading: false, isError: false, freshness: now });
    };

    /**
     * 🔴 这里**不重订、也不自行切兜底**：断线拒收由 transport 在同一句柄下退避重订（SIGLA-1115）；
     * 失效时 transport 先把该 key 置 stale / lost 再回调这里（ADR-0324 决定 2），兜底由新鲜度驱动。
     */
    const onStreamFailure = (error: unknown): void => {
      if (closed) return;
      spec.onStreamError?.(error);
    };

    const off = spec.subscribe(address, onFrame, onStreamFailure);

    /** 新鲜度从 fresh 掉下去 ⇒ HTTP 兜底接管；回到 fresh 由 `isStreamAuthoritative` 丢弃在途 HTTP。 */
    const syncFreshness = (): void => {
      if (closed) return;
      const next = freshness.getSnapshot();
      const prev = received.getState().freshness;
      if (next === prev) return;
      publishStatus({ freshness: next });
      if (prev === "fresh") {
        // 断过一次就得等新帧再认 WS 为权威：重订 ack 回 fresh 时帧还没到，在途 HTTP 不能丢。
        streamed = false;
        void fetchOnce().catch(() => undefined);
      }
    };
    const offFreshness = freshness.subscribe(syncFreshness);
    syncFreshness();

    handles.set(address, {
      fetchOnce,
      isStreamAuthoritative,
    });

    // 冷启动立刻拉一份：WS 首帧最快也要一个推送周期，屏不该空等它。
    void fetchOnce().catch(() => undefined);

    return () => {
      closed = true;
      stopPoll();
      handles.delete(address);
      offFreshness();
      off();
      offDisplay();
      raf.cancel();
    };
  }

  return {
    storeFor: (address) => feed.storeFor(address),
    receivedFor: (address) => feed.receivedFor(address),
    retain: (address, options = {}) => feed.retain(address, options),
    refresh: async (address) => {
      const handle = handles.get(address);
      if (handle === undefined || handle.isStreamAuthoritative()) return;
      await handle.fetchOnce();
    },
    refreshAll: async () => {
      const addresses = [...handles.keys()] as ReadonlyArray<Address>;
      await Promise.all(
        addresses.map(async (address) => {
          const handle = handles.get(address);
          if (handle === undefined || handle.isStreamAuthoritative()) return;
          await handle.fetchOnce();
        }),
      );
    },
  };
}
