/**
 * useSpotAssetCtx — 单 coin 实时 ctx（activeSpotAssetCtx WS → SpotAssetCtxFeed）。
 * market=null 时返回 undefined；切 coin 时旧 store 自动释放，新 coin 从空 state 起步。
 */
import { useEffect } from "react";
import { createStore } from "zustand/vanilla";

import type { MarketDataDemand } from "@sigla/shared-kernel";

import type { SpotMarket } from "../../../domain/entities/SpotMarket";
import { spotTickerFromAssetCtx, type SpotTicker } from "../../../domain/entities/SpotTicker";
import type { SpotAssetCtx } from "../../../domain/SpotAssetCtx";
import type { SpotAssetCtxState } from "../../../infrastructure/spotMarketDataFeeds";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";
import { useDisplayStore } from "./useDisplaySelection";

const EMPTY_STORE = createStore<SpotAssetCtxState>(() => ({ ctx: undefined }));

export function useSpotAssetCtx(
  market: SpotMarket | null,
  demand: MarketDataDemand,
): SpotAssetCtx | undefined {
  const feed = useSpotRuntime().assetCtxFeed;
  const wsCoin = market?.wsCoin ?? null;
  const { display, data } = demand;

  // 订阅只跟数据需求走：sheet 遮挡（display=false）不退订，已收到的数据原样保留（ADR-0130）。
  useEffect(() => {
    if (!wsCoin || !data) return;
    return feed.retain(wsCoin);
  }, [feed, wsCoin, data]);

  const store = wsCoin ? feed.storeFor(wsCoin) : EMPTY_STORE;
  return useDisplayStore(store, (s) => s.ctx, display);
}

/** 单 pair 的行情 ticker 读模型（ctx 帧 → `SpotTicker`）；ctx 未到为 undefined。 */
export function useSpotTicker(
  market: SpotMarket | null,
  demand: MarketDataDemand,
): SpotTicker | undefined {
  const ctx = useSpotAssetCtx(market, demand);
  return ctx === undefined ? undefined : spotTickerFromAssetCtx(ctx);
}
