/**
 * useSpotBbo — 单 pair 真实最优买卖价（bbo WS → SpotBboFeed）。
 *
 * 与盘口 grouping 完全解耦：`l2Book` 帧带 `nSigFigs`/`mantissa` 聚合，首档只是「桶」而非 BBO；
 * Spread 等流动性读数必须走 HL 专用 `bbo` channel。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
 */
import { useEffect } from "react";
import { createStore } from "zustand/vanilla";

import type { MarketDataDemand } from "@sigla/shared-kernel";
import type { ChaseBbo } from "@sigla/trading-kernel";

import { spotBboDisplay } from "../../../application/market-data/spotBboDisplay";
import type { SpotMarket } from "../../../domain/entities/SpotMarket";
import { projectSpotSpread, type SpotSpreadMetrics } from "../../../domain/entities/SpotSpread";
import type { SpotBboState } from "../../../infrastructure/spotMarketDataFeeds";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";
import { useDisplaySelection } from "./useDisplaySelection";

const EMPTY_STORE = createStore<SpotBboState>(() => ({ snapshot: undefined }));

export function useSpotBbo(
  market: SpotMarket | null | undefined,
  demand: MarketDataDemand,
): ChaseBbo | undefined {
  const feed = useSpotRuntime().bboFeed;
  const wsCoin = market?.wsCoin ?? null;
  const { display, data } = demand;

  // 订阅只跟数据需求走：sheet 遮挡（display=false）不退订，已收到的数据原样保留（ADR-0130）。
  useEffect(() => {
    if (!wsCoin || !data) return;
    return feed.retain(wsCoin);
  }, [feed, wsCoin, data]);

  const source = spotBboDisplay(wsCoin ? feed.receivedFor(wsCoin) : EMPTY_STORE);
  return useDisplaySelection(source, (s) => s, display);
}

/** 真实 BBO 价差读模型（盘口中缝 Spread）；BBO 未就绪各字段为 null，不回退到分组档。 */
export function useSpotSpread(
  market: SpotMarket | null | undefined,
  demand: MarketDataDemand,
): SpotSpreadMetrics {
  return projectSpotSpread(useSpotBbo(market, demand));
}
