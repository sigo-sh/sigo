/**
 * useExchangeRepo — 读 perps runtime 里该 TradingSigner 的那份写面 bundle（ADR-0323 §4）。
 * 同一 signer（account 按 (账户, agent) 地址一份）→ 同一 `{ repo, session, writer }`，全部调用点共用；
 * 切网走整页 reload（ADR-0019），不经此路径。
 *
 * reconcile 接线：随 hook 生命周期持有 openOrders 快照 → `session.reconcile` 的接线（断线期间
 * 成交/被撤的已 ack 单出清，幽灵 in-flight 单闭环）；runtime 按引用计数，每个 session 只接一条。
 */
import { useEffect } from "react";

import type { TradingSigner } from "@sigla/account";
import { usePlatformRuntime } from "@sigla/runtime-registry";

import type { PerpsExchangeRepository } from "../../../infrastructure/exchange/PerpsExchangeRepository";
import type { PerpsExchangeBundle } from "../../providers/perpsExchangeBundles";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";

export type { PerpsExchangeBundle } from "../../providers/perpsExchangeBundles";

export function useExchangeBundle(
  signer: TradingSigner | undefined,
): PerpsExchangeBundle | undefined {
  const { exchangeBundles } = usePerpsRuntime();
  const { network } = usePlatformRuntime();
  const bundle = signer ? exchangeBundles.bundleFor(signer, network) : undefined;

  useEffect(() => {
    if (!bundle) return;
    return exchangeBundles.retainReconcile(bundle);
  }, [bundle, exchangeBundles]);

  return bundle;
}

export function useExchangeRepo(
  signer: TradingSigner | undefined,
): PerpsExchangeRepository | undefined {
  return useExchangeBundle(signer)?.repo;
}
