import { useLayoutEffect, useMemo } from "react";
import BigNumber from "bignumber.js";

import {
  useTradingIdentity,
  useTradingSigner,
  useUnresolvedWriteAttemptStore,
} from "@sigla/account";
import {
  dataOnlyDemand,
  worstFreshness,
  type Address,
  type MarketDataDemand,
} from "@sigla/shared-kernel";

import type { ResolveSpotOrderTicketInput } from "../../../application/order/resolveSpotOrderTicket";
import { spotTicketWriteTarget } from "../../../application/order/spotUnresolvedAttempt";
import { createSpotTicketExecutor } from "../../../application/order/submitSpotTicket";
import {
  SpotOrderTicketRuntime,
  type SpotOrderTicketController,
} from "../../../application/order/ticket/SpotOrderTicketRuntime";
import type { SpotMarket } from "../../../domain/entities/SpotMarket";
import { projectSpotBbo } from "../../../domain/entities/SpotOrderBookProjection";
import { useSpotChaseRunner } from "../../providers/spotChaseRunnerContext";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";
import { useSpotAccountStore } from "../balance/spotAccountStore";
import { useSpotExchangeRepo } from "./useSpotExchangeRepo";

export type {
  SpotOrderTicketController,
  SpotOrderTicketSnapshot,
} from "../../../application/order/ticket/SpotOrderTicketRuntime";

export interface UseSpotOrderTicketInput {
  /**
   * 壳的屏级需求（ADR-0130）：`data` 管输入订阅，`display` 管展示发布。sheet 遮挡只关
   * `display`——订阅与已收到的数据都留着，关掉 sheet 或在 sheet 里用到时零等待。
   */
  readonly demand: MarketDataDemand;
  readonly market: SpotMarket;
  readonly address: Address | undefined;
  readonly maxSlippageBps: number;
  /**
   * HL `userFees` 的现货档（壳读、这里只转交）。确认页的费率档与预估费用由它喂
   * `summarizeSpotOrderConfirmation`；未到时省略，确认页照实印 —。
   */
  readonly feeRates?: ResolveSpotOrderTicketInput["feeRates"];
  readonly chaseBoundary?: NonNullable<ResolveSpotOrderTicketInput["chase"]>["boundary"];
  /** 永续侧活跃 Chase 数（全局五单上限与现货合计）；必填，漏接即编译失败。 */
  readonly readOtherChaseActiveCount: () => number;
}

type SpotTicketReceivedInput = Omit<
  ResolveSpotOrderTicketInput,
  "draft" | "attempted" | "writerReady"
>;

function createInputCache<T>() {
  let previous: ReadonlyArray<unknown> = [];
  let cached: T | undefined;
  return (sources: ReadonlyArray<unknown>, read: () => T) => {
    if (cached && sources.every((value, index) => Object.is(value, previous[index]))) return cached;
    previous = sources;
    cached = read();
    return cached;
  };
}

export function useSpotOrderTicket(input: UseSpotOrderTicketInput): SpotOrderTicketController {
  const { market, address, maxSlippageBps, readOtherChaseActiveCount } = input;
  const { display, data } = input.demand;
  const boundaryEnabled = input.chaseBoundary?.enabled ?? false;
  const boundaryUnit = input.chaseBoundary?.unit ?? "percent";
  const boundaryValue = input.chaseBoundary?.value ?? "";
  const sources = useSpotRuntime();
  const signer = useTradingSigner();
  const identity = useTradingIdentity();
  const repo = useSpotExchangeRepo(signer);
  const runner = useSpotChaseRunner();
  const attempts = useUnresolvedWriteAttemptStore();
  // 只为让账户流在票据挂载期保持在订；票据自己读 `received`，不吃展示合帧。
  useSpotAccountStore(address, dataOnlyDemand(input.demand));

  const runtime = useMemo(() => {
    const readCached = createInputCache<SpotTicketReceivedInput>();
    const readBook = createInputCache<SpotTicketReceivedInput["book"]>();
    // 提交由内核跑完并分类成回执（ADR-0187）：离线 / 写口未就绪 / 抛错都折进回执，不向壳抛。
    const executor = createSpotTicketExecutor({
      repo,
      runner,
      isOnline: sources.isOnline,
      unresolved: attempts,
      readAuthority: (cloid) =>
        signer
          ? sources.info.getOrderAuthority(signer.accountAddress, cloid)
          : Promise.resolve({ status: "unknown" }),
    });
    return new SpotOrderTicketRuntime({
      unresolved: attempts,
      retainInputs: () => {
        const releases = [
          sources.midsFeed.retain({ display: false }),
          sources.ctxsFeed.retain({ display: false }),
          sources.bboFeed.retain(market.wsCoin, { display: false }),
          sources.l2Feed.retain(market.wsCoin, { display: false }),
          ...(address ? [sources.accountFeed.retain(address, { display: false })] : []),
        ];
        return () => releases.forEach((release) => release());
      },
      subscribeInputs: (listener) => {
        const off = [
          sources.midsFeed.received.subscribe(listener),
          sources.ctxsFeed.received.subscribe(listener),
          sources.bboFeed.receivedFor(market.wsCoin).subscribe(listener),
          sources.l2Feed.receivedFor(market.wsCoin).subscribe(listener),
          // 预填闸（ADR-0324 决定 7）：freshness 是独立发布面，不走 store 帧通知。
          sources.midsFeed.freshness.subscribe(listener),
          sources.l2Feed.freshnessFor(market.wsCoin).subscribe(listener),
          // 盘口视图自己的 stale（feed 离开 live 超宽限期）：点档回填的价就来自它发布的档位。
          sources.orderBooks.forMarket(market).subscribe(listener),
          ...(address ? [sources.accountFeed.receivedFor(address).subscribe(listener)] : []),
          ...(runner ? [runner.subscribe(listener)] : []),
          attempts.subscribe(listener),
        ];
        return () => off.forEach((release) => release());
      },
      identity: `${sources.network}:${address ?? signer?.accountAddress ?? "anonymous"}:${market.wsCoin}:${market.assetIndex}`,
      identityGeneration: identity,
      isIdentityCurrent: identity.isCurrent,
      isCurrent: () =>
        !!repo &&
        signer?.isCurrent?.() !== false &&
        (address === undefined || signer?.accountAddress === address),
      isWriterReady: (kind) => (kind === "chase" ? runner !== null : !!repo),
      read: () => {
        const accountState =
          address === undefined ? undefined : sources.accountFeed.receivedFor(address).getState();
        const account = accountState?.account;
        // 预填闸（ADR-0324 决定 7）：余额流非 fresh（或未连钱包）时百分比 / Max 预填即停；mid 非 fresh
        // 时按「mid 未到」处理，复用 order-ticket 的挂起分支。
        const sizePresetDisabled = (accountState?.freshness ?? "stale") !== "fresh";
        const midFresh = sources.midsFeed.freshness.getSnapshot() === "fresh";
        // 点档填价闸：盘口 raw channel 与 HlOrderBook 自己的新鲜度取最差态（同一 FeedFreshness）。
        const bookPrefillDisabled =
          worstFreshness(
            sources.l2Feed.freshnessFor(market.wsCoin).getSnapshot(),
            sources.orderBooks.forMarket(market).getState().freshness,
          ) !== "fresh";
        const mid = midFresh ? sources.midsFeed.received.getState().mids[market.wsCoin] : undefined;
        const markPx = sources.ctxsFeed.received.getState().ctxs.get(market.wsCoin)?.markPx;
        const raw = sources.bboFeed.receivedFor(market.wsCoin).getState().snapshot;
        const receivedBook = sources.l2Feed.receivedFor(market.wsCoin).getState().snapshot;
        // 时间戳不参与吃档估算；完整接收态仍由 feed 保留。
        const book = readBook([receivedBook], () =>
          receivedBook ? { bids: receivedBook.bids, asks: receivedBook.asks } : undefined,
        );
        const ownSessions = runner?.sessionsSnapshot();
        const otherActiveCount = readOtherChaseActiveCount();
        const baseRow = account?.balanceOf(market.tokenIdx) ?? undefined;
        const quoteRow = account?.balanceOf(market.quoteTokenIdx) ?? undefined;
        // 身份键取规范化字符串而非 BigNumber 实例：后者每帧换身份，缓存会永远命不中。
        const next = [
          baseRow?.total.toFixed(),
          baseRow?.hold.toFixed(),
          quoteRow?.total.toFixed(),
          quoteRow?.hold.toFixed(),
          sizePresetDisabled,
          midFresh,
          bookPrefillDisabled,
          mid,
          markPx,
          raw?.bid?.px,
          raw?.ask?.px,
          book,
          ownSessions,
          otherActiveCount,
          attempts.getSnapshot(),
        ];
        return readCached(next, () => {
          const base = baseRow?.available;
          const quote = quoteRow?.available;
          const bbo = raw
            ? projectSpotBbo(raw.bid ? [raw.bid] : [], raw.ask ? [raw.ask] : [])
            : undefined;
          return {
            market,
            maxSlippageBps,
            availableBase: base ?? new BigNumber(0),
            availableQuote: quote ?? new BigNumber(0),
            hasAvailableBase: base != null,
            hasAvailableQuote: quote != null,
            sizePresetDisabled,
            bookPrefillDisabled,
            ...(mid !== undefined ? { mid } : {}),
            ...(markPx !== undefined ? { markPx } : {}),
            ...(bbo ? { bbo } : {}),
            ...(book ? { book } : {}),
            chase: {
              bbo,
              boundary: { enabled: boundaryEnabled, unit: boundaryUnit, value: boundaryValue },
              sessions: ownSessions ?? [],
              otherActiveCount,
            },
            unresolved: {
              buy: attempts.isUnresolved(spotTicketWriteTarget(market, "buy")),
              sell: attempts.isUnresolved(spotTicketWriteTarget(market, "sell")),
            },
          };
        });
      },
      execute: executor.execute,
      // 票据未决尝试只经显式重查解除（ADR-0204 修订）：只回读原 cloid，永不重发。
      recheck: (side) => executor.recheck(market, side),
    });
  }, [
    market,
    address,
    maxSlippageBps,
    boundaryEnabled,
    boundaryUnit,
    boundaryValue,
    readOtherChaseActiveCount,
    sources,
    repo,
    runner,
    signer,
    identity,
    attempts,
  ]);

  // 🔴 费率经 setter 推进 runtime，而不是进 `useMemo` 依赖：它是异步到的**纯展示**值，
  // 进依赖会在费率落地那一刻重建整个票据（＝清掉用户正在填的草稿）。
  useLayoutEffect(() => {
    runtime.setConfirmationFeeRates(input.feeRates);
  }, [runtime, input.feeRates]);
  useLayoutEffect(() => runtime.setDemand({ display, data }), [runtime, display, data]);
  useLayoutEffect(() => runtime.activate(), [runtime]);
  return runtime.controller;
}
