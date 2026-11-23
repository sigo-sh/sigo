/**
 * allDexsClearinghouseFeed —— `allDexsClearinghouseState` 账户帧的按地址共享 store（SIGLA-1443）。
 *
 * 机制（retain/release refcount · rAF latest-wins 合帧 · display 需求闸 · 零引用即退订且保留最后一份 ·
 * 按 transport 新鲜度接管 HTTP 兜底）全部由 kernel 的 `defineAccountFeed` 内化；本文件只声明这条
 * channel 的领域部分。
 *
 * 为什么必须是共享 store：晚挂载的消费方（持仓 sheet、portfolio 切屏）挂载即同步读到最新帧。
 * 旧实现每个 hook 各存一份 `useState`，而 transport 不向后来的 handler 回放最近一帧，
 * 新挂载的读只能干等下一次 WS 推送。
 *
 * 🔴 **按 DEX 的 HTTP 兜底**（ADR-0324 决定 3，推翻 SIGLA-1443 的「纯 WS，无 HTTP 兜底」）：文档没有
 * 全 DEX 的 info 请求（`dex: "ALL_DEXS"` 实测回 `null`，testnet 2026-10-16），故 WS 非 `fresh` 时只对
 * 主 DEX + 最后一帧里有持仓或资金的 DEX 逐个发 `clearinghouseState({ user, dex })`，上限 10 个、5s 一次；
 * 冷启动无帧只查主 DEX。各 DEX 并发、单 DEX 失败只让该 DEX `lost`；结果按 DEX 并进上一帧。选 DEX 与
 * 合并规则见 `perDexFallback`。WS 回 `fresh` 即停轮询（原语互斥落地）。断线重订由 transport 退避负责
 * （SIGLA-1115）。
 */
import {
  defineAccountFeed,
  type AccountFeed,
  type AccountFeedStatus,
  type Address,
  type FeedFreshness,
  type FreshnessSource,
  type Unsubscribe,
} from "@sigla/shared-kernel";

import type { PerpsDexAccountRiskSlice } from "../../domain/entities/PerpsAccountRiskSlice";
import type { PerpsDexPositionsSlice } from "../../domain/entities/PerpsDexPositions";
import type { AllDexsClearinghouseFrame } from "../PerpsSubscriptionRepository";
import {
  dexFreshnessAfterPoll,
  mergeDexSlices,
  planDexPolls,
  type SdkPerpDexState,
} from "./perDexFallback";
import { createPerpsDexAccountRiskDecoder } from "./perpsDexAccountRiskFrames";
import { createPerpsDexPositionsDecoder } from "./perpsDexPositionsFrames";

/** 兜底轮询节奏：WS 本身 ~5s 周期（SIG-61），HTTP 跟同一节奏。 */
const FALLBACK_POLL_MS = 5_000;

interface AllDexsClearinghousePayload {
  /** 全部 DEX 的风险切片；`undefined` = 首帧未到。 */
  readonly risk: ReadonlyArray<PerpsDexAccountRiskSlice> | undefined;
  /** 有持仓的 DEX 切片；`undefined` = 首帧未到。 */
  readonly positions: ReadonlyArray<PerpsDexPositionsSlice> | undefined;
  /**
   * 按 DEX 的新鲜度。`undefined` = 本载荷是 WS 全量帧，每个 DEX 跟随 feed 的 `freshness`；
   * 有值 = 按 DEX 的 HTTP 兜底落过地，表内逐 DEX 判定、表外 DEX 一律 `lost`。读法用 {@link dexFreshnessOf}。
   */
  readonly freshnessByDex: ReadonlyMap<string, FeedFreshness> | undefined;
}

export type AllDexsClearinghouseFeedState = AllDexsClearinghousePayload & AccountFeedStatus;

export type AllDexsClearinghouseFeed = AccountFeed<AllDexsClearinghouseFeedState>;

/**
 * 某个 DEX 切片此刻的新鲜度（壳渲染 stale / lost 态用）。
 *
 * 表内 `fresh` = 最近一轮 HTTP 兜底查到了该 DEX（≤ 一个轮询周期前的权威快照），与 feed 级 `freshness`
 * （只说 WS 推送流）是两个维度。整轮全部失败时原语不落地载荷、表停在上一轮——兜底判错（`isError`，
 * 连续失败达阈值）后一律 `lost`，不让过期的 `fresh` 挂着。
 */
export function dexFreshnessOf(
  state: Pick<AllDexsClearinghouseFeedState, "freshness" | "freshnessByDex" | "isError">,
  dex: string,
): FeedFreshness {
  if (state.freshnessByDex === undefined) return state.freshness;
  if (state.isError) return "lost";
  return state.freshnessByDex.get(dex) ?? "lost";
}

/** feed 内部帧：WS 全量帧，或一轮按 DEX 兜底的结果。 */
type FeedFrame =
  | { readonly kind: "all"; readonly frame: AllDexsClearinghouseFrame }
  | {
      readonly kind: "byDex";
      /** 本轮查到的 DEX；它们的切片以本帧为准。 */
      readonly settled: ReadonlySet<string>;
      readonly risk: ReadonlyArray<PerpsDexAccountRiskSlice>;
      readonly positions: ReadonlyArray<PerpsDexPositionsSlice>;
      readonly freshnessByDex: ReadonlyMap<string, FeedFreshness>;
    };

function reduce(prev: AllDexsClearinghousePayload, frame: FeedFrame): AllDexsClearinghousePayload {
  // WS 帧是全量快照，整份替换；两份切片的身份稳定由解码器保证（没变的帧交回同一个数组）。
  if (frame.kind === "all") {
    return { risk: frame.frame.risk, positions: frame.frame.positions, freshnessByDex: undefined };
  }
  return {
    risk: mergeDexSlices(prev.risk ?? [], frame.settled, frame.risk),
    positions: mergeDexSlices(prev.positions ?? [], frame.settled, frame.positions),
    freshnessByDex: frame.freshnessByDex,
  };
}

export function createAllDexsClearinghouseFeed(deps: {
  readonly subscribe: (
    address: Address,
    push: (frame: AllDexsClearinghouseFrame) => void,
    onError: (error: unknown) => void,
  ) => Unsubscribe;
  /** 这条 raw channel 的新鲜度（transport 按 key 计时，ADR-0324 决定 1）。 */
  readonly freshness: (address: Address) => FreshnessSource;
  /** 单 DEX 的 `clearinghouseState` wire（兜底用）。 */
  readonly loadDex: (address: Address, dex: string) => Promise<SdkPerpDexState>;
}): AllDexsClearinghouseFeed {
  // 兜底解码器按地址常驻：跨轮沿用没变的 DEX 切片（身份稳定，同 WS 路径）。
  const decoders = new Map<
    Address,
    {
      readonly risk: ReturnType<typeof createPerpsDexAccountRiskDecoder>;
      readonly positions: ReturnType<typeof createPerpsDexPositionsDecoder>;
    }
  >();
  const decodersFor = (address: Address) => {
    let entry = decoders.get(address);
    if (entry === undefined) {
      entry = {
        risk: createPerpsDexAccountRiskDecoder(),
        positions: createPerpsDexPositionsDecoder(address),
      };
      decoders.set(address, entry);
    }
    return entry;
  };

  const loadByDex = async (address: Address): Promise<FeedFrame> => {
    const prev = feed.receivedFor(address).getState();
    const plan = planDexPolls(prev.risk, prev.positions);
    const results = await Promise.allSettled(
      plan.polled.map(async (dex) => [dex, await deps.loadDex(address, dex)] as const),
    );
    const states = results.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    );
    // 一个都没查到 ⇒ 整轮失败：交给原语计失败、退避与判错门。
    if (states.length === 0) {
      const firstFailure = results.find((result) => result.status === "rejected");
      throw firstFailure?.reason ?? new Error("allDexsClearinghouseState fallback: no dex polled");
    }
    const settled = new Set(states.map(([dex]) => dex));
    const decode = decodersFor(address);
    return {
      kind: "byDex",
      settled,
      risk: decode.risk(states),
      positions: decode.positions(states),
      freshnessByDex: dexFreshnessAfterPoll(plan, settled),
    };
  };

  const feed: AllDexsClearinghouseFeed = defineAccountFeed<FeedFrame, AllDexsClearinghousePayload>({
    initial: () => ({ risk: undefined, positions: undefined, freshnessByDex: undefined }),
    subscribe: (address, push, onError) =>
      deps.subscribe(address, (frame) => push({ kind: "all", frame }), onError),
    freshness: deps.freshness,
    reduce,
    fallback: { load: loadByDex, pollMs: FALLBACK_POLL_MS },
    onStreamError: (error) => {
      console.warn("[perps] allDexsClearinghouseState subscription failed", error);
    },
  });
  return feed;
}
