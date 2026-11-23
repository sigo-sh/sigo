import { useEffect, useMemo } from "react";

import type { TradingSigner } from "@sigla/account";
import { usePlatformRuntime } from "@sigla/runtime-registry";
import { createCryptoCloidGenerator, wireOpenOrdersReconcile } from "@sigla/shared-kernel";

import { SpotOrderSession } from "../../../domain/order/SpotOrderSession";
import { SpotExchangeRepository } from "../../../infrastructure/SpotExchangeRepository";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";

export function useSpotExchangeBundle(signer: TradingSigner | undefined) {
  const runtime = useSpotRuntime();
  const { network } = usePlatformRuntime();
  const bundle = useMemo(() => {
    if (!signer) return undefined;
    const session = new SpotOrderSession({ cloidGen: createCryptoCloidGenerator() });
    // client / 直发出口取 signer 已装好策略（nonce / 过期 / nonce 冲突重试）的那份（ADR-0323 §4）。
    const repo = new SpotExchangeRepository({
      client: signer.exchange,
      session,
      network,
      rawActions: signer.dispatchL1,
      agentAddress: signer.agentAddress,
    });
    return { repo, session, addr: signer.accountAddress };
  }, [signer, network]);

  useEffect(() => {
    if (!bundle) return;
    return wireOpenOrdersReconcile(runtime.sub, bundle.addr, bundle.session);
  }, [bundle, runtime]);

  return bundle;
}

export function useSpotExchangeRepo(
  signer: TradingSigner | undefined,
): SpotExchangeRepository | undefined {
  return useSpotExchangeBundle(signer)?.repo;
}
