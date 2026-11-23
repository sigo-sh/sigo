/**
 * perps 写面装配缓存（ADR-0323 §4）：按 TradingSigner 实例（`WeakMap`）一份 `{ repo, session, writer }`。
 *
 * 同一 signer 的所有调用点共用同一 OrderSession（in-flight cloid 索引不因 hook 重挂而丢）；
 * openOrders → `session.reconcile` 的接线按引用计数，每个 session 只接一条，最后一个持有者释放即断。
 */
import type { TradingSigner } from "@sigla/account";
import {
  createCryptoCloidGenerator,
  wireOpenOrdersReconcile,
  type NetworkConfig,
  type OpenOrdersSource,
  type Unsubscribe,
} from "@sigla/shared-kernel";

import { OrderSession } from "../../domain/entities/OrderSession";
import { PerpsExchangeRepository } from "../../infrastructure/exchange/PerpsExchangeRepository";
import { PerpsOrderSubmissionWriter } from "../../infrastructure/exchange/PerpsOrderSubmissionWriter";

export interface PerpsExchangeBundle {
  readonly repo: PerpsExchangeRepository;
  readonly session: OrderSession;
  readonly writer: PerpsOrderSubmissionWriter;
  readonly accountAddress: TradingSigner["accountAddress"];
}

export interface PerpsExchangeBundles {
  /** 该 signer 的唯一 bundle（首次取时构造）。 */
  bundleFor(signer: TradingSigner, network: NetworkConfig): PerpsExchangeBundle;
  /** 持有 bundle 的 openOrders 对账接线；返回释放函数（引用计数归零才退订）。 */
  retainReconcile(bundle: PerpsExchangeBundle): Unsubscribe;
}

export function createPerpsExchangeBundles(sub: OpenOrdersSource): PerpsExchangeBundles {
  const bundles = new WeakMap<TradingSigner, PerpsExchangeBundle>();
  const reconciles = new WeakMap<PerpsExchangeBundle, { count: number; stop: Unsubscribe }>();
  return {
    bundleFor(signer, network) {
      let bundle = bundles.get(signer);
      if (bundle === undefined) {
        bundle = {
          repo: new PerpsExchangeRepository({ client: signer.exchange }),
          session: new OrderSession({ cloidGen: createCryptoCloidGenerator() }),
          writer: new PerpsOrderSubmissionWriter({
            client: signer.exchange,
            dispatchL1: signer.dispatchL1,
            network,
            agentAddress: signer.agentAddress,
          }),
          accountAddress: signer.accountAddress,
        };
        bundles.set(signer, bundle);
      }
      return bundle;
    },
    retainReconcile(bundle) {
      let entry = reconciles.get(bundle);
      if (entry === undefined) {
        entry = {
          count: 0,
          stop: wireOpenOrdersReconcile(sub, bundle.accountAddress, bundle.session),
        };
        reconciles.set(bundle, entry);
      }
      entry.count += 1;
      const held = entry;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        held.count -= 1;
        if (held.count === 0) {
          held.stop();
          reconciles.delete(bundle);
        }
      };
    },
  };
}
