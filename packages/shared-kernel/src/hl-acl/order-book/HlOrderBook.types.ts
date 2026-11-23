import type BigNumber from "bignumber.js";

import type { FeedFreshness } from "../../feeds/freshness";
import type { Network } from "../../network/NetworkConfig";
import type { HlBookGrouping } from "./HlBookGrouping";

export interface HlBookMarketIdentity {
  readonly network: Network;
  readonly rawCoin: string;
}

export interface HlBookMarketDescription {
  readonly identity: HlBookMarketIdentity;
  readonly maxDecimalPlaces: number;
  readonly defaultGrouping: HlBookGrouping;
  readonly candidates?: ReadonlyArray<HlBookGrouping>;
  readonly formatStep?: (step: BigNumber) => string;
}

export interface HlBookMarketPolicy<Market, Snapshot> {
  describe(market: Market): HlBookMarketDescription;
  bestBid(snapshot: Snapshot): BigNumber | undefined;
}

export interface HlBookSourceRequest {
  readonly rawCoin: string;
  readonly grouping: HlBookGrouping;
  readonly retryIncremental?: boolean;
}

export interface HlBookSourceInfo {
  readonly actualGrouping: HlBookGrouping;
  readonly mode: "incremental" | "fallback";
}

export interface HlBookSourceObserver<Snapshot> {
  readonly next: (snapshot: Snapshot, info?: HlBookSourceInfo) => void;
  readonly status?: (status: { readonly feed: "connecting" }) => void;
  readonly error: (error: unknown) => void;
}

/** Context 的 HL L2 adapter 实现此 seam；生产实现走共享 transport，测试实现可确定性推帧。 */
export interface HlBookSource<Snapshot> {
  retain(request: HlBookSourceRequest, observer: HlBookSourceObserver<Snapshot>): () => void;
}

/** 平台 storage adapter 实现此 seam；descriptor ID 是唯一持久化值。 */
export interface HlBookGroupingPreferenceStore {
  loadGrouping(key: string): Promise<string | null>;
  saveGrouping(key: string, descriptorId: string): Promise<void>;
}

export interface HlBookGroupingOption {
  readonly id: string;
  readonly label: string;
}

/**
 * 订阅流的健康度，与「手上有没有盘口」正交。
 * 退订（`idle`）、重连（`connecting`）、断流（`failed`）都不清空已有 snapshot——
 * 只有 market identity 变化才让 `status` 回到 `empty`。
 */
export type HlBookFeedStatus = "idle" | "connecting" | "live" | "failed";

interface HlOrderBookStateBase<Snapshot> {
  readonly options: ReadonlyArray<HlBookGroupingOption>;
  readonly selectedOptionId: string | undefined;
  readonly snapshot: Snapshot | undefined;
  readonly feed: HlBookFeedStatus;
  /** `feed` 离开 `live` 已超过宽限期；只用于展示标记，不做命令门控（ADR-0115）。 */
  readonly stale: boolean;
  /**
   * 盘口对外的新鲜度（ADR-0324 决定 1：盘口保留自己的 `staleAfterMs` 机制，对外映射成同一个
   * `FeedFreshness`）：宽限期内 `fresh`；超宽限期后断流（`failed`）为 `lost`，其余为 `stale`。
   */
  readonly freshness: FeedFreshness;
  /** 用户已选、首帧未到的档位；在途期间 snapshot 仍属旧档位，壳不得按新档位渲染它。 */
  readonly pendingOptionId: string | undefined;
  readonly error: unknown;
  readonly select: (optionId: string) => void;
  readonly retry: () => void;
}

/** `isHlOrderBookRenderable` 的输入约束：判据只看这两位，不看 snapshot 的形状。 */
export interface HlOrderBookRenderability {
  readonly status: "empty" | "present";
  readonly pendingOptionId: string | undefined;
}

export type HlOrderBookState<Snapshot> =
  | (HlOrderBookStateBase<Snapshot> & {
      /** 本 market 一帧都没拿到过——唯一允许整块 loading / 失败态的情形。 */
      readonly status: "empty";
      readonly snapshot: undefined;
    })
  | (HlOrderBookStateBase<Snapshot> & {
      readonly status: "present";
      readonly snapshot: Snapshot;
      readonly selectedOptionId: string;
      /** 当前 snapshot 所属 grouping 投影出的真实数值步长。 */
      readonly activeStep: BigNumber;
    });

/** 分配式 Omit：保住判别联合，`isHlOrderBookRenderable` 的 narrowing 照常可用。 */
type OmitFromUnion<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/**
 * 只含状态面、不含 snapshot 的视图。
 * 档位选择器用它订阅，行情帧就不会把那张表一起拖去重渲——这条有集成测兜着。
 */
export type HlOrderBookStatusView = OmitFromUnion<HlOrderBookState<unknown>, "snapshot">;

export interface HlOrderBook<Market, Snapshot> {
  setMarket(market: Market | null): void;
  getState(): HlOrderBookState<Snapshot>;
  subscribe(listener: () => void): () => void;
  dispose(): void;
}

export interface CreateHlOrderBookOptions<Market, Snapshot> {
  readonly scheduleDisplay?: boolean;
  readonly policy: HlBookMarketPolicy<Market, Snapshot>;
  readonly source: HlBookSource<Snapshot>;
  readonly preferences: HlBookGroupingPreferenceStore;
  /**
   * 离开 `live` 多久后把 snapshot 标成 stale，默认 2000ms。
   * 健康的 `l2Book` 推送间隔 ≥0.5s，2s 约等于 4 个推送窗口，越过正常抖动；
   * 这是可调的展示常量，不是协议阈值。
   * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
   */
  readonly staleAfterMs?: number;
}
