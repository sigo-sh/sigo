import type BigNumber from "bignumber.js";

import { createDisplayPublisher } from "../../display/createDisplayPublisher";
import type { FeedFreshness } from "../../feeds/freshness";
import {
  createHlBookGroupingOptions,
  HlBookGrouping,
  projectHlBookGroupingStep,
  type ProjectedHlBookGroupingOption,
} from "./HlBookGrouping";
import type {
  CreateHlOrderBookOptions,
  HlBookFeedStatus,
  HlBookGroupingOption,
  HlBookMarketDescription,
  HlBookMarketIdentity,
  HlBookSourceInfo,
  HlOrderBook,
  HlOrderBookRenderability,
  HlOrderBookState,
} from "./HlOrderBook.types";

export type {
  CreateHlOrderBookOptions,
  HlBookFeedStatus,
  HlOrderBookRenderability,
  HlOrderBookStatusView,
  HlBookGroupingOption,
  HlBookGroupingPreferenceStore,
  HlBookMarketDescription,
  HlBookMarketIdentity,
  HlBookMarketPolicy,
  HlBookSource,
  HlBookSourceObserver,
  HlBookSourceInfo,
  HlBookSourceRequest,
  HlOrderBook,
  HlOrderBookState,
} from "./HlOrderBook.types";

/** 默认 stale 宽限期，见 `CreateHlOrderBookOptions.staleAfterMs`。 */
const DEFAULT_STALE_AFTER_MS = 2_000;

interface CurrentMarket<Market> {
  readonly market: Market;
  readonly description: HlBookMarketDescription;
  readonly preferenceKey: string;
  readonly specificationKey: string;
}

/**
 * 盘口能不能照着当前档位画——壳侧渲染判据的唯一出处。
 *
 * 断线（`feed: "failed"`）、退订（`"idle"`）、重连（`"connecting"`）都**不**影响：
 * source 交付 l2 归约或 l2Book 全量的自洽 snapshot，手上那份可继续显示。
 * 但切档位在途时快照仍属**旧**档位，按新档位的标签画它就是显示错误，必须挡住。
 */
export function isHlOrderBookRenderable<T extends HlOrderBookRenderability>(
  state: T,
): state is Extract<T, { readonly status: "present" }> {
  return state.status === "present" && state.pendingOptionId === undefined;
}

/** 「是不是同一个 market」的唯一判据：registry 分桶与 snapshot 保留共用同一把尺。 */
export function hlBookMarketIdentityKey(identity: HlBookMarketIdentity): string {
  return JSON.stringify([identity.network, identity.rawCoin]);
}

export function createHlBookGroupingPreferenceKey(identity: HlBookMarketIdentity): string {
  return `sigla-hl-book-grouping-v1:${identity.network}:${encodeURIComponent(identity.rawCoin)}`;
}

function specificationKey(description: HlBookMarketDescription): string {
  return JSON.stringify([
    description.identity.network,
    description.identity.rawCoin,
    description.maxDecimalPlaces,
    description.defaultGrouping.id,
    description.candidates?.map((candidate) => candidate.id) ?? null,
    description.formatStep !== undefined,
  ]);
}

function neutralOptions(
  options: ReadonlyArray<ProjectedHlBookGroupingOption>,
): ReadonlyArray<HlBookGroupingOption> {
  return options.map(({ id, label }) => ({ id, label }));
}

/** 模式位变化要立刻到屏；同模式下的行情更新才允许被展示预算合并。 */
function changesMode<Snapshot>(
  previous: HlOrderBookState<Snapshot>,
  next: HlOrderBookState<Snapshot>,
): boolean {
  return (
    previous.status !== next.status ||
    previous.feed !== next.feed ||
    previous.stale !== next.stale ||
    previous.selectedOptionId !== next.selectedOptionId ||
    previous.pendingOptionId !== next.pendingOptionId
  );
}

/** 盘口状态 → {@link FeedFreshness}（判据见 `HlOrderBookState.freshness`）。 */
export function hlOrderBookFreshness(feed: HlBookFeedStatus, stale: boolean): FeedFreshness {
  if (!stale) return "fresh";
  return feed === "failed" ? "lost" : "stale";
}

class DefaultHlOrderBook<Market, Snapshot> implements HlOrderBook<Market, Snapshot> {
  private readonly dependencies: CreateHlOrderBookOptions<Market, Snapshot>;
  private readonly staleAfterMs: number;
  private readonly listeners = new Set<() => void>();
  private readonly sessionPreferences = new Map<string, string>();
  private currentMarket: CurrentMarket<Market> | undefined;
  private requestedGrouping: HlBookGrouping | undefined;
  private sourceMode: "incremental" | "fallback" | undefined;
  private currentOptions: ReadonlyArray<ProjectedHlBookGroupingOption> = [];
  private releaseCurrent: (() => void) | undefined;
  private generation = 0;
  private writeQueue: Promise<void> = Promise.resolve();

  /** 最近一次承载数据的 market identity；`setMarket(null)` 不清，用来认出「同一个 market 回来了」。 */
  private identityKey: string | undefined;
  private snapshot: Snapshot | undefined;
  private snapshotOptionId: string | undefined;
  private activeStep: BigNumber | undefined;
  private pendingOptionId: string | undefined;
  private feed: HlBookFeedStatus = "idle";
  private stale = false;
  private error: unknown;
  private staleTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly selectAction = (optionId: string): void => this.select(optionId);
  private readonly retryAction = (): void => this.retry();
  private state: HlOrderBookState<Snapshot> = this.compose();
  private readonly display = createDisplayPublisher(this.state);

  constructor(dependencies: CreateHlOrderBookOptions<Market, Snapshot>) {
    this.dependencies = dependencies;
    this.staleAfterMs = dependencies.staleAfterMs ?? DEFAULT_STALE_AFTER_MS;
  }

  setMarket(market: Market | null): void {
    if (market === null) {
      if (this.currentMarket === undefined) return;
      this.generation += 1;
      this.releaseCurrent?.();
      this.releaseCurrent = undefined;
      this.currentMarket = undefined;
      // 只退订。grouping / options / snapshot 全部留着，回到同一 market 时不必重新转圈。
      this.setFeed("idle");
      this.commit();
      return;
    }

    const description = this.dependencies.policy.describe(market);
    if (description.identity.rawCoin.length === 0) {
      throw new Error("HL order book raw coin 不能为空");
    }

    const nextIdentityKey = hlBookMarketIdentityKey(description.identity);
    // 换 market 是唯一允许丢弃已有盘口的路径。
    if (nextIdentityKey !== this.identityKey) this.clearData();
    this.identityKey = nextIdentityKey;

    const nextSpecificationKey = specificationKey(description);
    if (this.currentMarket?.specificationKey === nextSpecificationKey) {
      this.currentMarket = { ...this.currentMarket, market, description };
      return;
    }

    this.generation += 1;
    this.releaseCurrent?.();
    this.releaseCurrent = undefined;
    const preferenceKey = createHlBookGroupingPreferenceKey(description.identity);
    this.currentMarket = {
      market,
      description,
      preferenceKey,
      specificationKey: nextSpecificationKey,
    };

    // 同一 market 回来且档位已知：跳过 hydration 那次 await，把陈旧窗口压到重订阅的往返。
    const knownGrouping = this.requestedGrouping;
    if (knownGrouping !== undefined) {
      this.startSubscription(knownGrouping, undefined, this.sourceMode === "fallback");
      return;
    }
    this.setFeed("connecting");
    this.commit();
    void this.hydrateAndSubscribe(this.generation, preferenceKey);
  }

  getState(): HlOrderBookState<Snapshot> {
    return this.dependencies.scheduleDisplay ? this.display.getSnapshot() : this.state;
  }

  subscribe(listener: () => void): () => void {
    if (this.dependencies.scheduleDisplay) return this.display.subscribe(listener);
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    this.display.dispose();
    this.generation += 1;
    this.releaseCurrent?.();
    this.releaseCurrent = undefined;
    this.currentMarket = undefined;
    this.identityKey = undefined;
    this.clearData();
    this.listeners.clear();
  }

  private async hydrateAndSubscribe(generation: number, preferenceKey: string): Promise<void> {
    let descriptorId = this.sessionPreferences.get(preferenceKey);
    if (descriptorId === undefined) {
      try {
        descriptorId =
          (await this.dependencies.preferences.loadGrouping(preferenceKey)) ?? undefined;
      } catch {
        descriptorId = undefined;
      }
    }
    if (generation !== this.generation || this.currentMarket?.preferenceKey !== preferenceKey)
      return;

    const grouping =
      (descriptorId === undefined ? undefined : HlBookGrouping.fromId(descriptorId)) ??
      this.currentMarket.description.defaultGrouping;
    this.startSubscription(grouping);
  }

  private startSubscription(
    grouping: HlBookGrouping,
    pendingOptionId?: string,
    retryIncremental = false,
  ): void {
    const currentMarket = this.currentMarket;
    if (currentMarket === undefined) return;
    const generation = ++this.generation;
    this.requestedGrouping = grouping;
    if (pendingOptionId !== undefined) this.pendingOptionId = pendingOptionId;
    this.setFeed("connecting");
    this.commit();

    let nextRelease: () => void;
    try {
      nextRelease = this.dependencies.source.retain(
        {
          rawCoin: currentMarket.description.identity.rawCoin,
          grouping,
          ...(retryIncremental ? { retryIncremental } : {}),
        },
        {
          next: (snapshot, info) => this.acceptSnapshot(generation, snapshot, info),
          status: () => {
            if (generation !== this.generation) return;
            this.setFeed("connecting");
            this.commit();
          },
          error: (error) => this.acceptFailure(generation, error),
        },
      );
    } catch (error) {
      this.acceptFailure(generation, error);
      return;
    }

    const previousRelease = this.releaseCurrent;
    this.releaseCurrent = nextRelease;
    previousRelease?.();
  }

  private acceptSnapshot(generation: number, snapshot: Snapshot, info?: HlBookSourceInfo): void {
    if (generation !== this.generation) return;
    const currentMarket = this.currentMarket;
    const grouping = info?.actualGrouping ?? this.requestedGrouping;
    if (currentMarket === undefined || grouping === undefined) return;

    const bestBid = this.dependencies.policy.bestBid(snapshot);
    if (bestBid === undefined || !bestBid.isFinite() || !bestBid.isGreaterThan(0)) return;

    let options: ReadonlyArray<ProjectedHlBookGroupingOption>;
    let activeStep: BigNumber;
    try {
      options = createHlBookGroupingOptions(bestBid, currentMarket.description.maxDecimalPlaces, {
        ...(info?.mode === "fallback"
          ? { candidates: [HlBookGrouping.full()] }
          : currentMarket.description.candidates
            ? { candidates: currentMarket.description.candidates }
            : {}),
        ...(currentMarket.description.formatStep
          ? { formatLabel: currentMarket.description.formatStep }
          : {}),
      });
      activeStep = projectHlBookGroupingStep(
        grouping,
        bestBid,
        currentMarket.description.maxDecimalPlaces,
      );
    } catch (error) {
      this.acceptFailure(generation, error);
      return;
    }
    if (options.length === 0) return;

    const equivalent =
      info?.mode === "fallback"
        ? options[0]
        : options.find((option) => option.step.isEqualTo(activeStep));
    if (equivalent === undefined) {
      const fallback = options[0];
      if (fallback === undefined) return;
      this.currentOptions = options;
      this.rememberSelection(currentMarket.preferenceKey, fallback.grouping.id);
      this.startSubscription(fallback.grouping, fallback.id);
      return;
    }

    this.currentOptions = options;
    this.sourceMode = info?.mode ?? "incremental";
    this.snapshot = snapshot;
    this.snapshotOptionId = equivalent.id;
    this.pendingOptionId = undefined;
    this.activeStep =
      this.activeStep !== undefined && this.activeStep.eq(activeStep)
        ? this.activeStep
        : activeStep;
    this.setFeed("live");
    this.commit();
  }

  private acceptFailure(generation: number, error: unknown): void {
    if (generation !== this.generation) return;
    this.setFeed("failed", error);
    this.commit();
  }

  private select(optionId: string): void {
    const option = this.currentOptions.find((candidate) => candidate.id === optionId);
    if (option === undefined) throw new Error(`未知的 order book grouping option: ${optionId}`);
    if (this.state.selectedOptionId === optionId) return;
    const preferenceKey = this.currentMarket?.preferenceKey;
    if (preferenceKey === undefined) return;

    this.rememberSelection(preferenceKey, option.grouping.id);
    this.startSubscription(option.grouping, option.id);
  }

  private retry(): void {
    const grouping = this.requestedGrouping;
    if ((this.feed !== "failed" && this.sourceMode !== "fallback") || grouping === undefined)
      return;
    this.startSubscription(grouping, undefined, true);
  }

  private rememberSelection(preferenceKey: string, descriptorId: string): void {
    this.sessionPreferences.set(preferenceKey, descriptorId);
    this.writeQueue = this.writeQueue
      .catch(() => undefined)
      .then(() => this.dependencies.preferences.saveGrouping(preferenceKey, descriptorId))
      .catch(() => undefined);
  }

  private clearData(): void {
    this.clearStaleTimer();
    this.requestedGrouping = undefined;
    this.sourceMode = undefined;
    this.currentOptions = [];
    this.snapshot = undefined;
    this.snapshotOptionId = undefined;
    this.activeStep = undefined;
    this.pendingOptionId = undefined;
    this.stale = false;
    this.error = undefined;
  }

  private setFeed(feed: HlBookFeedStatus, error?: unknown): void {
    this.feed = feed;
    this.error = feed === "failed" ? error : undefined;
    this.clearStaleTimer();
    if (feed === "live" || this.snapshot === undefined) {
      this.stale = false;
      return;
    }
    if (this.stale) return;
    this.staleTimer = setTimeout(() => {
      this.staleTimer = undefined;
      if (this.feed === "live" || this.snapshot === undefined) return;
      this.stale = true;
      this.commit();
    }, this.staleAfterMs);
  }

  private clearStaleTimer(): void {
    if (this.staleTimer === undefined) return;
    clearTimeout(this.staleTimer);
    this.staleTimer = undefined;
  }

  private compose(): HlOrderBookState<Snapshot> {
    const selectedOptionId = this.pendingOptionId ?? this.snapshotOptionId;
    const base = {
      options: neutralOptions(this.currentOptions),
      feed: this.feed,
      stale: this.stale,
      freshness: hlOrderBookFreshness(this.feed, this.stale),
      pendingOptionId: this.pendingOptionId,
      error: this.error,
      select: this.selectAction,
      retry: this.retryAction,
    };
    if (
      this.snapshot === undefined ||
      this.activeStep === undefined ||
      selectedOptionId === undefined
    ) {
      return { ...base, status: "empty", snapshot: undefined, selectedOptionId };
    }
    return {
      ...base,
      status: "present",
      snapshot: this.snapshot,
      selectedOptionId,
      activeStep: this.activeStep,
    };
  }

  private commit(): void {
    const previous = this.state;
    const next = this.compose();
    this.state = next;
    if (this.dependencies.scheduleDisplay) {
      this.display.publish(next, changesMode(previous, next));
      return;
    }
    for (const listener of [...this.listeners]) listener();
  }
}

export function createHlOrderBook<Market, Snapshot>(
  dependencies: CreateHlOrderBookOptions<Market, Snapshot>,
): HlOrderBook<Market, Snapshot> {
  return new DefaultHlOrderBook(dependencies);
}
