import { useLayoutEffect, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";

import {
  useAccountMode,
  useTradingIdentity,
  useTradingSigner,
  useUnresolvedWriteAttemptStore,
  type AccountAbstractionMode,
} from "@sigla/account";
import { ACCOUNT_MODE_QUERY_KEY } from "@sigla/account/server";
import { useCurrentNetwork } from "@sigla/runtime-registry";
import {
  dataOnlyDemand,
  worstFreshness,
  type Address,
  type MarketDataDemand,
} from "@sigla/shared-kernel";
import {
  countActiveChaseSessions,
  resolveChaseBoundary,
  reuseTicketResult,
  type ChaseDistanceUnit,
} from "@sigla/trading-kernel";

import { resolveTradingMode } from "../../../application/margin/tradingModePolicy";
import {
  recheckOrderForReceipt,
  startChaseForReceipt,
  submitOrderForReceipt,
} from "../../../application/order/submit/orderReceipt";
import { ticketWriteTarget } from "../../../application/order/submit/unresolvedAttempt";
import {
  PerpsOrderTicketRuntime,
  type PerpsOrderTicketController,
} from "../../../application/order/ticket/PerpsOrderTicketRuntime";
import {
  accountForTicketCalculation,
  type PerpsAccountReadState,
  type ResolvePerpsOrderTicketInput,
} from "../../../application/order/ticket/resolveOrderTicket";
import { findPositionInDexes } from "../../../application/position/positionsSelectors";
import type { UserFees } from "../../../domain/entities/AccountDto";
import type { AccountSummary } from "../../../domain/entities/AccountSummary";
import { hasActiveChaseOrder } from "../../../domain/entities/ChaseOrder";
import { projectPerpsBbo } from "../../../domain/entities/OrderBookProjection";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import { dexFreshnessOf } from "../../../infrastructure/all-dexs-clearinghouse/allDexsClearinghouseFeed";
import { currentSubscriptionCtx } from "../../../infrastructure/realtime/marketDataFeeds";
import { tradeCapacityKey } from "../../../infrastructure/realtime/tradeCapacityFeed";
import { useChaseRunner } from "../../providers/chaseRunnerContext";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useTradingMode } from "../../stores/useTradingMode";
import { useAccountSummary } from "../account/useAccountRead";
import { useUserFees } from "../account/useUserFees";
import { useExchangeBundle } from "./useExchangeRepo";
import { createOrderSubmitter } from "./useOrderSubmitOutcome";

export type {
  PerpsOrderTicketController,
  PerpsOrderTicketSnapshot,
} from "../../../application/order/ticket/PerpsOrderTicketRuntime";

export interface UsePerpsOrderTicketInput {
  /**
   * 壳的屏级需求（ADR-0130）：`data` 管输入订阅，`display` 管展示发布。sheet 遮挡只关
   * `display`——订阅与已收到的数据都留着，关掉 sheet 或在 sheet 里用到时零等待。
   */
  readonly demand: MarketDataDemand;
  readonly market: PerpMarket;
  readonly address: Address | undefined;
  readonly maxSlippageBps: number;
  readonly chaseBoundary?: {
    readonly enabled: boolean;
    readonly unit: ChaseDistanceUnit;
    readonly value: string;
  };
  /** 现货侧活跃 Chase 数（全局五单上限与永续合计）；必填，漏接即编译失败。 */
  readonly readOtherChaseActiveCount: () => number;
}

export function resolveAccountReadState(input: {
  readonly address: Address | undefined;
  readonly account: AccountSummary | undefined;
  readonly isError: boolean;
}): PerpsAccountReadState {
  if (input.address === undefined) return { status: "unavailable" };
  if (input.isError) {
    return input.account === undefined
      ? { status: "error" }
      : { status: "error", cachedAccount: input.account };
  }
  if (input.account !== undefined) return { status: "loaded", account: input.account };
  return { status: "loading" };
}

/** 仅在源引用变化时重建命令输入；闭包生命周期属于单个 runtime。 */
function createInputCache<T>(stabilize?: (previous: T | undefined, next: T) => T) {
  let sources: ReadonlyArray<unknown> = [];
  let input: T | undefined;
  return (next: ReadonlyArray<unknown>, read: () => T) => {
    if (input && next.every((value, index) => Object.is(value, sources[index]))) return input;
    sources = next;
    const value = read();
    input = stabilize ? stabilize(input, value) : value;
    return input;
  };
}

export function useOrderTicket(input: UsePerpsOrderTicketInput): PerpsOrderTicketController {
  const { market, address, maxSlippageBps, readOtherChaseActiveCount } = input;
  const { display, data } = input.demand;
  const boundaryEnabled = input.chaseBoundary?.enabled ?? false;
  const boundaryUnit = input.chaseBoundary?.unit ?? "absolute";
  const boundaryValue = input.chaseBoundary?.value ?? "";
  const sources = usePerpsRuntime();
  const currentNetwork = useCurrentNetwork();
  const query = useQueryClient();
  const signer = useTradingSigner();
  const identity = useTradingIdentity();
  const bundle = useExchangeBundle(signer);
  const runner = useChaseRunner();
  const attempts = useUnresolvedWriteAttemptStore();
  // hooks 仅保留已有订阅需求和展示通知；命令从下面的接收层读取，不消费其返回值。
  useAccountSummary(address, dataOnlyDemand(input.demand));
  useAccountMode(address, input.demand);
  useUserFees(address, input.demand);

  const runtime = useMemo(() => {
    const readCached =
      createInputCache<Omit<ResolvePerpsOrderTicketInput, "draft" | "attempted">>();
    const readBbo = createInputCache<ResolvePerpsOrderTicketInput["bbo"]>();
    const readChase = createInputCache<ResolvePerpsOrderTicketInput["chase"]>();
    const readBook = createInputCache<ResolvePerpsOrderTicketInput["book"]>(reuseTicketResult);
    return new PerpsOrderTicketRuntime({
      unresolved: attempts,
      retainInputs: () => {
        const releases = [
          sources.assetCtx.retain(market.coin, { display: false }),
          sources.l2.retain(market.coin, { display: false }),
          sources.bbo.retain(market.coin, { display: false }),
          ...(address
            ? [
                sources.tradeCapacity.retain(tradeCapacityKey(address, market.coin), {
                  display: false,
                }),
              ]
            : []),
          // 账户摘要 feed（SIG-64）：业务持有者，不驱动展示合帧；下方 read() 从接收层同步取用。
          ...(address ? [sources.account.summary.retain(address, { display: false })] : []),
          // SIGLA-1310：HIP-3 市场的持仓在所属 DEX 的 clearinghouse 里，主 DEX 摘要查不到；
          // 复用 usePerpsDexPositions 同一份按地址共享的 `allDexsClearinghouseState` feed（refcount，
          // 多一个持有者不多开 WS），下方 read() 从接收层同步取用。
          ...(address && !market.isMainDex
            ? [sources.allDexsClearinghouse.retain(address, { display: false })]
            : []),
        ];
        return () => releases.forEach((release) => release());
      },
      subscribeInputs: (listener) => {
        const off = [
          sources.assetCtx.receivedFor(market.coin).subscribe(listener),
          sources.l2.receivedFor(market.coin).subscribe(listener),
          sources.bbo.receivedFor(market.coin).subscribe(listener),
          // 预填闸（ADR-0324 决定 7）：freshness 是独立发布面，不走 store 帧通知。
          sources.assetCtx.freshnessFor(market.coin).subscribe(listener),
          sources.l2.freshnessFor(market.coin).subscribe(listener),
          // 盘口视图自己的 stale（feed 离开 live 超宽限期）：点档回填的价就来自它发布的档位。
          sources.orderBooks.forMarket(market).subscribe(listener),
          sources.tradeCapacity
            .receivedFor(tradeCapacityKey(address, market.coin))
            .subscribe(listener),
          ...(address
            ? [
                sources.tradeCapacity
                  .freshnessFor(tradeCapacityKey(address, market.coin))
                  .subscribe(listener),
              ]
            : []),
          ...(address && !market.isMainDex
            ? [sources.allDexsClearinghouse.receivedFor(address).subscribe(listener)]
            : []),
          ...(address ? [sources.account.summary.receivedFor(address).subscribe(listener)] : []),
          query.getQueryCache().subscribe((event) => {
            if (event.type !== "updated") return;
            const key = event.query.queryKey as ReadonlyArray<unknown>;
            if (
              (key[0] === "perps" &&
                key[1] === "userFees" &&
                key[2] === address &&
                key[3] === sources.info) ||
              (key[0] === ACCOUNT_MODE_QUERY_KEY[0] &&
                key[1] === ACCOUNT_MODE_QUERY_KEY[1] &&
                key[2] === address)
            )
              listener();
          }),
          ...(runner ? [runner.subscribe(listener)] : []),
          useTradingMode.subscribe(listener),
          attempts.subscribe(listener),
        ];
        return () => off.forEach((release) => release());
      },
      isIdentityCurrent: identity.isCurrent,
      identityGeneration: identity,
      isCurrent: () =>
        !!bundle &&
        (address === undefined || bundle.accountAddress === address) &&
        signer?.isCurrent?.() !== false,
      identity: `${sources.network}:${address ?? signer?.accountAddress ?? "anonymous"}:${market.coin}:${market.assetIndex}`,
      read: () => {
        const accountFeedState = address
          ? sources.account.summary.receivedFor(address).getState()
          : undefined;
        // 预填闸（ADR-0324 决定 7）：账户摘要与逐方向额度任一路非 fresh，百分比 / Max 预填即停。
        const accountFreshness = accountFeedState?.freshness ?? "stale";
        const capacityFreshness = address
          ? sources.tradeCapacity.freshnessFor(tradeCapacityKey(address, market.coin)).getSnapshot()
          : "stale";
        // HIP-3 市场的持仓在所属 DEX 的切片里：该 DEX 非 fresh（如冷启动 HTTP 兜底只查到主 DEX、WS 首帧
        // 未到）时持仓是「未知」不是「无」——不读切片，百分比 / Max 预填同样停（SIG-50 R6）。
        const dexFeedState =
          market.perpDex === null || !address
            ? undefined
            : sources.allDexsClearinghouse.receivedFor(address).getState();
        const dexFreshness =
          dexFeedState === undefined || market.perpDex === null
            ? "fresh"
            : dexFreshnessOf(dexFeedState, market.perpDex);
        const sizePresetDisabled =
          worstFreshness(accountFreshness, capacityFreshness, dexFreshness) !== "fresh";
        const midFresh = sources.assetCtx.freshnessFor(market.coin).getSnapshot() === "fresh";
        // 点档填价闸：盘口 raw channel 与 HlOrderBook 自己的新鲜度取最差态（同一 FeedFreshness）。
        const bookPrefillDisabled =
          worstFreshness(
            sources.l2.freshnessFor(market.coin).getSnapshot(),
            sources.orderBooks.forMarket(market).getState().freshness,
          ) !== "fresh";
        const accountReadState = resolveAccountReadState({
          address,
          account: accountFeedState?.data,
          isError: accountFeedState?.isError ?? false,
        });
        const account = accountForTicketCalculation(accountReadState);
        const accountMode = query.getQueryData<AccountAbstractionMode>([
          ...ACCOUNT_MODE_QUERY_KEY,
          address,
          currentNetwork,
        ]);
        const capacity = sources.tradeCapacity
          .receivedFor(tradeCapacityKey(address, market.coin))
          .getState().capacity;
        const ctx = currentSubscriptionCtx(sources.assetCtx.receivedFor(market.coin).getState());
        const receivedBook = sources.l2.receivedFor(market.coin).getState().snapshot;
        // 时间戳与挂单笔数不参与执行估算；完整接收态仍由 source 保留。
        const book = readBook([receivedBook], () =>
          receivedBook
            ? {
                bids: receivedBook.bids.map(({ px, sz }) => ({ px, sz })),
                asks: receivedBook.asks.map(({ px, sz }) => ({ px, sz })),
              }
            : undefined,
        );
        const rawBbo = sources.bbo.receivedFor(market.coin).getState().snapshot;
        const feeRates = query.getQueryData<UserFees>(["perps", "userFees", address, sources.info]);
        const cached = useTradingMode.getState().byCoin[market.coin];
        const sessions = runner?.sessionsSnapshot();
        const otherCount = readOtherChaseActiveCount();
        // SIGLA-1310：主 DEX 市场继续从 `account`（主 DEX 摘要）取仓，行为零变化；HIP-3 市场改走
        // 上方 retainInputs 持有的全 DEX 持仓 feed——主 DEX clearinghouse 里没有这些仓位。
        const dexPositions = dexFreshness === "fresh" ? dexFeedState?.positions : undefined;
        const dexPosition = market.isMainDex
          ? undefined
          : findPositionInDexes(dexPositions, market.coin);
        const latestSources = [
          accountFeedState?.data,
          accountFeedState?.isError,
          accountFreshness,
          capacityFreshness,
          dexFreshness,
          midFresh,
          bookPrefillDisabled,
          accountMode,
          capacity,
          ctx?.midPx,
          ctx?.markPx,
          book,
          rawBbo?.bid?.px,
          rawBbo?.ask?.px,
          feeRates,
          cached,
          sessions,
          otherCount,
          dexPositions,
          attempts.getSnapshot(),
        ];
        return readCached(latestSources, () => {
          const bbo = readBbo([rawBbo?.bid?.px, rawBbo?.ask?.px], () =>
            rawBbo
              ? projectPerpsBbo(rawBbo.bid ? [rawBbo.bid] : [], rawBbo.ask ? [rawBbo.ask] : [])
              : undefined,
          );
          const position = market.isMainDex ? account?.findPosition(market.coin) : dexPosition;
          const mode = resolveTradingMode({
            market,
            ...(capacity?.tradingMode ? { authoritative: capacity.tradingMode } : {}),
            ...(position ? { position } : {}),
            ...(cached ? { cached } : {}),
          });
          const chaseContext = readChase([sessions, otherCount, bbo], () => ({
            activeCount: countActiveChaseSessions(sessions ?? []) + otherCount,
            hasActiveFor: (coin: string, side: "buy" | "sell") =>
              hasActiveChaseOrder(sessions ?? [], coin, side),
            boundaryFor: (side: "buy" | "sell") =>
              resolveChaseBoundary({
                market,
                side,
                bbo,
                enabled: boundaryEnabled,
                unit: boundaryUnit,
                value: boundaryValue,
              }),
          }));
          return {
            market,
            leverage: mode.leverage,
            marginMode: mode.marginMode,
            isTradingModeAuthoritative: mode.isAuthoritative,
            maxSlippageBps,
            accountReadState,
            ...(accountMode ? { accountMode } : {}),
            ...(capacity ? { capacity } : {}),
            ...(book ? { book } : {}),
            ...(bbo ? { bbo } : {}),
            // 非 fresh 时按「mid 未到」处理，复用 order-ticket 的挂起分支（ADR-0324 决定 7）。
            ...(midFresh && ctx?.midPx != null ? { mid: ctx.midPx } : {}),
            ...(ctx?.markPx !== undefined ? { mark: ctx.markPx } : {}),
            sizePresetDisabled,
            bookPrefillDisabled,
            // 持仓读侧新鲜度：同一份已喂预填闸的信号；无地址时持仓本就是 unavailable，不另给。
            ...(address
              ? { positionFreshness: market.isMainDex ? accountFreshness : dexFreshness }
              : {}),
            ...(feeRates ? { feeRates } : {}),
            ...(chaseContext ? { chase: chaseContext } : {}),
            ...(dexPosition ? { dexPosition } : {}),
            unresolved: {
              buy: attempts.isUnresolved(ticketWriteTarget(market.coin, "buy")),
              sell: attempts.isUnresolved(ticketWriteTarget(market.coin, "sell")),
            },
          };
        });
      },
      // 提交由内核跑完并分类成回执（ADR-0187）：离线 / 写口未就绪 / 抛错都折进回执，不向壳抛。
      execute: (vars, phase) => {
        const unresolved = {
          ledger: attempts,
          target: ticketWriteTarget(vars.market.coin, vars.side),
        };
        return vars.kind === "chase"
          ? startChaseForReceipt({
              vars,
              isOnline: sources.isOnline,
              runner,
              ...(bundle ? { signerAddress: () => bundle.writer.signerAddress() } : {}),
              unresolved,
            })
          : submitOrderForReceipt({
              vars,
              isOnline: sources.isOnline,
              submission: bundle ? createOrderSubmitter(bundle, sources.info) : undefined,
              onPhase: phase,
              unresolved,
            });
      },
      // 票据未决尝试只经显式重查解除（ADR-0204 修订）：只回读原 cloid，永不重发。
      recheck: (side) =>
        recheckOrderForReceipt({
          submission: bundle ? createOrderSubmitter(bundle, sources.info) : undefined,
          coin: market.coin,
          unresolved: { ledger: attempts, target: ticketWriteTarget(market.coin, side) },
        }),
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
    currentNetwork,
    query,
    bundle,
    runner,
    signer,
    identity,
    attempts,
  ]);

  useLayoutEffect(() => runtime.setDemand({ display, data }), [runtime, display, data]);
  useLayoutEffect(() => runtime.activate(), [runtime]);
  return runtime.controller;
}
