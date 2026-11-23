import { useEffect, useMemo, type ReactNode } from "react";

import { useTradingSigner, useUnresolvedWriteAttemptStore } from "@sigla/account";
import { usePlatformRuntime } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import {
  ChaseRunner,
  type ChaseBboSource,
  type ChaseClock,
  type ChaseOrderSubmitter,
} from "@sigla/trading-kernel";

import {
  cancelSpotChaseLeg,
  createSpotChaseUnknownResolver,
} from "../../application/order/spotChaseAuthority";
import type { SpotMarket } from "../../domain/entities/SpotMarket";
import { projectSpotBbo } from "../../domain/entities/SpotOrderBookProjection";
import { useSpotChaseFillSync } from "../hooks/order/useSpotChaseFillSync";
import { useSpotChaseOpenOrdersSync } from "../hooks/order/useSpotChaseOpenOrdersSync";
import { useSpotExchangeBundle } from "../hooks/order/useSpotExchangeRepo";
import { SpotChaseRunnerContext } from "./spotChaseRunnerContext";
import { useSpotRuntime } from "./spotRuntimeSlot";

const systemChaseClock: ChaseClock = {
  now: () => Date.now(),
  every: (intervalMs, callback) => {
    const timer = setInterval(() => void callback(), intervalMs);
    return () => clearInterval(timer);
  },
};

function isRateLimitError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return /(?:^|\D)429(?:\D|$)/.test(message);
}

function nextChaseNonce(): number {
  const value = new Uint32Array(1);
  globalThis.crypto.getRandomValues(value);
  return (value[0] ?? 0) & 0x7fff;
}

class SpotChaseBboSource implements ChaseBboSource<SpotMarket> {
  private readonly runtime: ReturnType<typeof useSpotRuntime>;

  constructor(runtime: ReturnType<typeof useSpotRuntime>) {
    this.runtime = runtime;
  }

  read(market: SpotMarket) {
    const snapshot = this.runtime.bboFeed.receivedFor(market.wsCoin).getState().snapshot;
    return snapshot
      ? projectSpotBbo(snapshot.bid ? [snapshot.bid] : [], snapshot.ask ? [snapshot.ask] : [])
      : undefined;
  }

  retain(market: SpotMarket): () => void {
    return this.runtime.bboFeed.retain(market.wsCoin, { display: false });
  }
}

export function SpotChaseRunnerProvider({ children }: { readonly children: ReactNode }) {
  const signer = useTradingSigner();
  const runtime = useSpotRuntime();
  const { transactionExpiry } = usePlatformRuntime();
  const bundle = useSpotExchangeBundle(signer);
  const attempts = useUnresolvedWriteAttemptStore();
  const resources = useMemo(() => {
    if (!bundle) return null;
    const bbo = new SpotChaseBboSource(runtime);
    const readAuthority = (
      address: Address,
      cloid: Parameters<typeof runtime.info.getOrderAuthority>[1],
    ) => runtime.info.getOrderAuthority(address, cloid);
    const submit: ChaseOrderSubmitter<SpotMarket>["submit"] = async (vars) => {
      // 签名前读一次,留作 unknown 腿的有界终态判据（SIGLA-1319），口径同 perps ChaseRunnerProvider。
      const expiresAtMs = transactionExpiry.expiresAfter();
      let result;
      try {
        result = await bundle.repo.submitOrder(vars.market, {
          side: vars.side,
          size: vars.size,
          price: vars.price,
          tif: "Alo",
          cloid: vars.cloid,
        });
      } catch (error) {
        const reason = error instanceof Error ? error.message : "Spot order request was not sent";
        if (
          isRateLimitError(error) ||
          (typeof error === "object" &&
            error !== null &&
            "requestSent" in error &&
            error.requestSent === false)
        ) {
          return {
            status: "rejected",
            reason,
            ...(isRateLimitError(error) ? {} : { requestSent: false }),
          };
        }
        return {
          status: "unknown",
          cloid: vars.cloid,
          ...(expiresAtMs !== undefined ? { expiresAtMs } : {}),
        };
      }
      if (result.status === "filled") {
        return {
          status: "filled",
          cloid: result.cloid,
          size: result.totalSz ?? vars.size,
          averagePrice: result.avgPx ?? vars.price,
        };
      }
      if (result.status === "error") {
        return { status: "rejected", reason: result.error ?? "Spot chase order rejected" };
      }
      if (result.oid === undefined) {
        return {
          status: "unknown",
          cloid: result.cloid,
          ...(expiresAtMs !== undefined ? { expiresAtMs } : {}),
        };
      }
      return { status: "accepted", cloid: result.cloid, oid: result.oid };
    };
    const runner = new ChaseRunner<SpotMarket>({
      bbo,
      clock: systemChaseClock,
      submitter: { submit },
      canceler: {
        cancelAndWaitForTerminal: async (market, leg) => {
          return cancelSpotChaseLeg({
            address: bundle.addr,
            cloid: leg.cloid,
            fallbackRemainingSize: leg.size,
            read: readAuthority,
            cancel: () => bundle.repo.cancelOrder(market, leg.oid),
          });
        },
      },
      unknownResolver: createSpotChaseUnknownResolver({
        address: bundle.addr,
        session: bundle.session,
        read: readAuthority,
        onConcluded: (cloid) => attempts.concludeCloid(cloid),
      }),
      nextNonce: nextChaseNonce,
    });
    return { bbo, runner };
  }, [bundle, runtime, attempts, transactionExpiry]);

  useSpotChaseFillSync(resources?.runner ?? null, runtime.sub, bundle?.addr);
  useSpotChaseOpenOrdersSync(resources?.runner ?? null, runtime.sub, bundle?.addr);

  useEffect(
    () => () => {
      resources?.runner.stopAll();
      resources?.runner.destroy();
    },
    [resources],
  );

  return (
    <SpotChaseRunnerContext.Provider value={resources?.runner ?? null}>
      {children}
    </SpotChaseRunnerContext.Provider>
  );
}
