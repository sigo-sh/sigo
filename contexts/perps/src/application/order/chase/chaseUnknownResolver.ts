import type { Cloid } from "@sigla/shared-kernel";

import type { OrderSession } from "../../../domain/entities/OrderSession";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { OrderAuthority } from "../submit/OrderSubmitter";
import type { ChaseUnknownResolver } from "./ChaseRunner";

interface CreateChaseUnknownResolverInput {
  readonly session: OrderSession;
  readonly readAuthority: (cloid: Cloid) => Promise<OrderAuthority>;
  /**
   * 权威已知道这条腿（存在或已拒）时回调：解除它登记过的未决写尝试（ADR-0204）。缺剩余量时 runner
   * 仍按 unknown 续查，但「落没落地」已有结论，不必再锁用户。
   */
  readonly onConcluded?: (cloid: Cloid) => void;
}

/** 解释权威订单状态并同步 OrderSession；React Provider 只负责注入 reader。 */
export function createChaseUnknownResolver(
  input: CreateChaseUnknownResolverInput,
): ChaseUnknownResolver {
  return {
    resolve: async (_market: PerpMarket, cloid: Cloid) => {
      const authority = await input.readAuthority(cloid);
      if (authority.status === "unknownOid") return { status: "unknown" };
      input.onConcluded?.(cloid);
      if (authority.status === "rejected") {
        input.session.markRejected(cloid);
        return { status: "rejected", reason: authority.reason ?? authority.orderStatus };
      }
      if (authority.orderStatus === "open" && authority.oid !== undefined) {
        input.session.confirmOpen(cloid, authority.oid);
        return { status: "open", oid: authority.oid };
      }
      if (authority.orderStatus === "filled") input.session.markFilled(cloid);
      else input.session.markAccepted(cloid);
      return authority.remainingSize === undefined
        ? { status: "unknown" }
        : { status: "terminal", remainingSize: authority.remainingSize };
    },
  };
}
