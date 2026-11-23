import { useEffect, useMemo } from "react";

import type { TradingSigner } from "@sigla/account";
import { usePlatformRuntime } from "@sigla/runtime-registry";
import { wireOpenOrdersReconcile } from "@sigla/shared-kernel";

import { OutcomeExchangeRepository } from "../../../infrastructure/OutcomeExchangeRepository";
import { useOutcomeRuntime } from "../../providers/outcomeRuntimeSlot";

export function useOutcomeExchangeRepo(
  signer: TradingSigner | undefined,
): OutcomeExchangeRepository | undefined {
  const runtime = useOutcomeRuntime();
  const { network } = usePlatformRuntime();
  const bundle = useMemo(() => {
    if (!signer) return undefined;
    const session = runtime.orderSessionFor(signer.accountAddress);
    // client 取 signer 已装好策略（nonce / 过期 / nonce 冲突重试）的那份（ADR-0323 §4）。
    const repo = new OutcomeExchangeRepository({
      client: signer.exchange,
      session,
      network,
      agentAddress: signer.agentAddress,
    });
    return { repo, session, addr: signer.accountAddress };
  }, [signer, runtime, network]);

  useEffect(() => {
    if (!bundle) return;
    return wireOpenOrdersReconcile(runtime.sub, bundle.addr, bundle.session);
  }, [bundle, runtime]);

  return bundle?.repo;
}
