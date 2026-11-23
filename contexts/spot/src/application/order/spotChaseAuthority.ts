import type { Address, Cloid } from "@sigla/shared-kernel";
import { isChaseOrderAlreadyTerminalError, type ChaseUnknownResolver } from "@sigla/trading-kernel";

import type { SpotMarket } from "../../domain/entities/SpotMarket";
import type { SpotOrderAuthority } from "../../domain/order/SpotOrderAuthority";
import type { SpotOrderSession } from "../../domain/order/SpotOrderSession";

interface SpotChaseAuthorityDeps {
  readonly address: Address;
  readonly session: SpotOrderSession;
  readonly read: (address: Address, cloid: Cloid) => Promise<SpotOrderAuthority>;
}

export function createSpotChaseUnknownResolver(
  deps: SpotChaseAuthorityDeps & {
    /**
     * 权威已知道这条腿（存在或已拒）时回调：解除它登记过的未决写尝试（ADR-0204）。runner 之后
     * 怎么续查不影响「落没落地」已有结论，不必再锁用户。
     */
    readonly onConcluded?: (cloid: Cloid) => void;
  },
): ChaseUnknownResolver<SpotMarket> {
  return {
    resolve: async (_market, cloid) => {
      const authority = await deps.read(deps.address, cloid);
      if (authority.status === "unknown") return { status: "unknown" };
      deps.onConcluded?.(cloid);
      if (authority.status === "rejected") {
        deps.session.markRejected(cloid);
        return { status: "rejected", reason: authority.reason };
      }
      if (authority.orderStatus === "open") {
        deps.session.confirmOpen(cloid, authority.oid);
        return { status: "open", oid: authority.oid };
      }
      if (authority.orderStatus === "filled") deps.session.markFilled(cloid);
      else deps.session.markAccepted(cloid);
      return { status: "terminal", remainingSize: authority.remainingSize };
    },
  };
}

export async function waitForSpotChaseTerminal(
  deps: Omit<SpotChaseAuthorityDeps, "session">,
  cloid: Cloid,
): Promise<{ readonly remainingSize: string }> {
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline) {
    const authority = await deps.read(deps.address, cloid);
    if (authority.status === "existing" && authority.orderStatus !== "open") {
      return { remainingSize: authority.remainingSize };
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Timed out waiting for canceled Spot Chase leg to become terminal");
}

export async function cancelSpotChaseLeg(
  deps: Omit<SpotChaseAuthorityDeps, "session"> & {
    readonly cloid: Cloid;
    readonly fallbackRemainingSize: string;
    readonly cancel: () => Promise<void>;
  },
): Promise<{ readonly remainingSize: string }> {
  try {
    await deps.cancel();
  } catch (error) {
    if (!isChaseOrderAlreadyTerminalError(error)) throw error;
    const authority = await deps.read(deps.address, deps.cloid);
    if (authority.status === "unknown") {
      return { remainingSize: deps.fallbackRemainingSize };
    }
  }
  return waitForSpotChaseTerminal(deps, deps.cloid);
}
