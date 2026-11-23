import { useEffect, useMemo, type ReactNode } from "react";

import { useTradingSigner, useUnresolvedWriteAttemptStore } from "@sigla/account";
import { usePlatformRuntime } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND, type Address, type Cloid } from "@sigla/shared-kernel";

import { cancelChaseLeg } from "../../application/order/chase/chaseCancel";
import { rebuildChaseHistory } from "../../application/order/chase/chaseHistory";
import {
  ChaseRunner,
  type ChaseClock,
  type ChaseOrderSubmitter,
} from "../../application/order/chase/ChaseRunner";
import { toChaseSubmitResult } from "../../application/order/chase/chaseSubmitOutcome";
import { createChaseUnknownResolver } from "../../application/order/chase/chaseUnknownResolver";
import type { PerpMarket } from "../../domain/entities/PerpMarket";
import type { PerpsInfoRepository } from "../../infrastructure/PerpsInfoRepository";
import { useUserFills } from "../hooks/account/useAccountRead";
import { usePerpMarkets } from "../hooks/market-data/useMarketMid";
import { useChaseFillSync } from "../hooks/order/useChaseFillSync";
import { useChaseOpenOrdersSync } from "../hooks/order/useChaseOpenOrdersSync";
import { useExchangeBundle } from "../hooks/order/useExchangeRepo";
import { createOrderSubmitter } from "../hooks/order/useOrderSubmitOutcome";
import { ChaseHistoryContext, ChaseRunnerContext } from "./chaseRunnerContext";
import { usePerpsRuntime } from "./perpsRuntimeSlot";
import { RuntimeChaseBboSource } from "./RuntimeChaseBboSource";

const systemChaseClock: ChaseClock = {
  now: () => Date.now(),
  every: (intervalMs, callback) => {
    const timer = setInterval(() => void callback(), intervalMs);
    return () => clearInterval(timer);
  },
};

function nextChaseNonce(): number {
  const value = new Uint32Array(1);
  globalThis.crypto.getRandomValues(value);
  return (value[0] ?? 0) & 0x7fff;
}

async function waitForChaseLegTerminal(
  info: PerpsInfoRepository,
  accountAddress: Address,
  cloid: Cloid,
): Promise<{ readonly remainingSize: string }> {
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline) {
    const authority = await info.getOrderAuthority(accountAddress, cloid);
    if (
      authority.status === "existing" &&
      authority.orderStatus !== "open" &&
      authority.remainingSize !== undefined
    ) {
      return { remainingSize: authority.remainingSize };
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Timed out waiting for canceled Chase leg to become terminal");
}

interface ChaseRunnerProviderProps {
  readonly children: ReactNode;
}

export function ChaseRunnerProvider({ children }: ChaseRunnerProviderProps) {
  const signer = useTradingSigner();
  const runtime = usePerpsRuntime();
  const { transactionExpiry } = usePlatformRuntime();
  const bundle = useExchangeBundle(signer);
  const attempts = useUnresolvedWriteAttemptStore();
  const fills = useUserFills(signer?.accountAddress, ACTIVE_MARKET_DATA_DEMAND).data;
  const { markets } = usePerpMarkets();
  const marketsByCoin = new Map(markets.map((market) => [market.coin, market]));
  const rebuiltHistory = rebuildChaseHistory(fills ?? [], (coin) => marketsByCoin.get(coin));
  const resources = useMemo(() => {
    if (!bundle) return null;
    const bbo = new RuntimeChaseBboSource(runtime.bbo);
    const orderSubmitter = createOrderSubmitter(bundle, runtime.info);
    const unknownResolver = createChaseUnknownResolver({
      session: bundle.session,
      readAuthority: (cloid) => runtime.info.getOrderAuthority(bundle.accountAddress, cloid),
      onConcluded: (cloid) => attempts.concludeCloid(cloid),
    });
    const submit: ChaseOrderSubmitter<PerpMarket>["submit"] = async (vars) => {
      // 签名前读一次,留作 unknown 腿的有界终态判据（SIGLA-1319）；比 SDK 内部实际签名时刻早几毫秒,
      // 取的是更早的保守 deadline,不会让 runner 等得比协议保证更久。
      const expiresAtMs = transactionExpiry.expiresAfter();
      const outcome = await orderSubmitter.submit(vars);
      return toChaseSubmitResult(outcome, vars.price, expiresAtMs);
    };
    const runner = new ChaseRunner<PerpMarket>({
      bbo,
      clock: systemChaseClock,
      submitter: { submit },
      canceler: {
        cancelAndWaitForTerminal: async (market, leg) => {
          return cancelChaseLeg({
            leg,
            cancel: () => bundle.repo.cancelOrder(market, leg.oid),
            waitForTerminal: () =>
              waitForChaseLegTerminal(runtime.info, bundle.accountAddress, leg.cloid),
          });
        },
      },
      unknownResolver,
      nextNonce: nextChaseNonce,
    });
    return { bbo, runner };
  }, [bundle, runtime.bbo, runtime.info, attempts, transactionExpiry]);
  useChaseFillSync(resources?.runner ?? null, runtime.sub, signer?.accountAddress);
  useChaseOpenOrdersSync(resources?.runner ?? null, runtime.sub, signer?.accountAddress);

  useEffect(
    () => () => {
      resources?.runner.stopAll();
      resources?.runner.destroy();
    },
    [resources],
  );

  return (
    <ChaseRunnerContext.Provider value={resources?.runner ?? null}>
      <ChaseHistoryContext.Provider value={rebuiltHistory}>{children}</ChaseHistoryContext.Provider>
    </ChaseRunnerContext.Provider>
  );
}
