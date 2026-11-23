import { useLayoutEffect, useMemo } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import BigNumber from "bignumber.js";

import {
  useTradingIdentity,
  useTradingSigner,
  useUnresolvedWriteAttemptStore,
} from "@sigla/account";
import { dataOnlyDemand, type Address, type MarketDataDemand } from "@sigla/shared-kernel";

import { createOutcomeOrderExecutor } from "../../../application/order/executeOutcomeOrderTicket";
import {
  OutcomeOrderTicketRuntime,
  type OutcomeOrderTicketController,
  type OutcomeOrderTicketReceived,
} from "../../../application/order/ticket/OutcomeOrderTicketRuntime";
import type { OutcomeOrderFeeRates } from "../../../domain/calculators/outcomeOrderFeeRates";
import { OutcomeBalance, type OutcomeBalanceFields } from "../../../domain/entities/OutcomeBalance";
import type { OutcomeMarket } from "../../../domain/entities/OutcomeMarket";
import type { OutcomeRuntime } from "../../providers/outcomeRuntime";
import { useOutcomeRuntime } from "../../providers/outcomeRuntimeSlot";
import { outcomeBalancesQueryKey, useOutcomeBalances } from "../useOutcomeBalances";
import { useOutcomeExchangeRepo } from "./useOutcomeExchangeRepo";

export type {
  OutcomeOrderTicketController,
  OutcomeOrderTicketSnapshot,
} from "../../../application/order/ticket/OutcomeOrderTicketRuntime";

export interface UseOutcomeOrderTicketInput {
  /**
   * 壳的屏级需求（ADR-0130）：`data` 管输入订阅，`display` 管展示发布。遮挡只关 `display`——
   * 订阅与已收到的数据都留着；失焦 / 后台才释放。
   */
  readonly demand: MarketDataDemand;
  readonly market: OutcomeMarket;
  readonly address: Address | undefined;
  /** HL 现货费率（`userFees.spotTakerRate`/`spotMakerRate`）；未到即缺省（下单表单 Fee 行用）。 */
  readonly feeRates?: OutcomeOrderFeeRates;
}

const ZERO = new BigNumber(0);

function availableOf(fields: OutcomeBalanceFields | undefined): BigNumber {
  return fields === undefined ? ZERO : new OutcomeBalance(fields).available;
}

/**
 * 接收层读口：余额直读 query 缓存（与 `useOutcomeBalances` 同一份）、mid 直读 allMids 接收层。
 * 三个来源引用都没变就复用上一份投影——裁决缓存按 `received` 身份命中。
 */
function createReceivedReader(
  query: QueryClient,
  sources: OutcomeRuntime,
  market: OutcomeMarket,
  balancesKey: ReturnType<typeof outcomeBalancesQueryKey>,
): () => OutcomeOrderTicketReceived {
  const coins = { yes: market.coinFor("yes"), no: market.coinFor("no") };
  const tokens = { yes: market.tokenIdFor("yes"), no: market.tokenIdFor("no") };
  let cached:
    | {
        readonly balances: ReadonlyArray<OutcomeBalanceFields> | undefined;
        readonly yesMid: string | undefined;
        readonly noMid: string | undefined;
        readonly received: OutcomeOrderTicketReceived;
      }
    | undefined;
  return () => {
    const balances = query.getQueryData<ReadonlyArray<OutcomeBalanceFields>>(balancesKey);
    const mids = sources.midsFeed.received.getState().mids;
    const yesMid = mids[coins.yes];
    const noMid = mids[coins.no];
    if (
      cached !== undefined &&
      cached.balances === balances &&
      cached.yesMid === yesMid &&
      cached.noMid === noMid
    )
      return cached.received;
    const received: OutcomeOrderTicketReceived = {
      market,
      availableQuote: availableOf(balances?.find((row) => row.coin === market.quoteToken)),
      availableShares: {
        yes: availableOf(balances?.find((row) => row.token === tokens.yes)),
        no: availableOf(balances?.find((row) => row.token === tokens.no)),
      },
      mids: {
        ...(yesMid !== undefined ? { yes: yesMid } : {}),
        ...(noMid !== undefined ? { no: noMid } : {}),
      },
    };
    cached = { balances, yesMid, noMid, received };
    return received;
  };
}

export function useOutcomeOrderTicket(
  input: UseOutcomeOrderTicketInput,
): OutcomeOrderTicketController {
  const { market, address } = input;
  const { display, data } = input.demand;
  const sources = useOutcomeRuntime();
  const query = useQueryClient();
  const signer = useTradingSigner();
  const identity = useTradingIdentity();
  const repo = useOutcomeExchangeRepo(signer);
  const attempts = useUnresolvedWriteAttemptStore();
  // 只为让余额流在票据挂载期保持在订；票据自己读接收层，不吃展示合帧。
  useOutcomeBalances(address, dataOnlyDemand(input.demand));

  const runtime = useMemo(() => {
    const balancesKey = outcomeBalancesQueryKey(address, sources.account);
    return new OutcomeOrderTicketRuntime({
      identity: `${sources.network}:${address ?? signer?.accountAddress ?? "anonymous"}:${market.outcomeId}`,
      identityGeneration: identity,
      isIdentityCurrent: identity.isCurrent,
      isCurrent: () =>
        !!repo &&
        signer?.isCurrent?.() !== false &&
        (address === undefined || signer?.accountAddress === address),
      writerReady: repo !== undefined,
      executor: createOutcomeOrderExecutor({
        repo,
        market,
        isOnline: sources.isOnline,
        unresolved: attempts,
        readAuthority: signer
          ? (cloid, signal) => sources.info.getOrderAuthority(signer.accountAddress, cloid, signal)
          : undefined,
      }),
      retainInputs: () => sources.midsFeed.retain({ display: false }),
      subscribeInputs: (listener) => {
        const off = [
          sources.midsFeed.received.subscribe(listener),
          attempts.subscribe(listener),
          query.getQueryCache().subscribe((event) => {
            if (event.type !== "updated") return;
            const key = event.query.queryKey as ReadonlyArray<unknown>;
            if (balancesKey.every((part, index) => Object.is(part, key[index]))) listener();
          }),
        ];
        return () => off.forEach((release) => release());
      },
      read: createReceivedReader(query, sources, market, balancesKey),
    });
  }, [market, address, sources, query, repo, signer, identity, attempts]);

  useLayoutEffect(() => runtime.setDemand({ display, data }), [runtime, display, data]);
  useLayoutEffect(() => runtime.activate(), [runtime]);
  useLayoutEffect(() => {
    runtime.setFeeRates(input.feeRates);
  }, [runtime, input.feeRates]);
  return runtime.controller;
}
