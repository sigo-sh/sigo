import type { Cloid } from "@sigla/shared-kernel";

import type { OutcomeOrderAuthority } from "../../domain/order/OutcomeOrderAuthority";
import type { PlaceOutcomeOrderResult } from "../../infrastructure/OutcomeExchangeRepository";

/** 按 cloid 读交易所权威态（`orderStatus`）。 */
export type OutcomeOrderAuthorityReader = (
  cloid: Cloid,
  signal: AbortSignal,
) => Promise<OutcomeOrderAuthority>;

/** 最多三次、每次两秒；只回读原 cloid，不重发。unknownOid 或查询失败不能证明拒单。 */
export async function recoverOutcomeOrder(
  result: PlaceOutcomeOrderResult,
  read: OutcomeOrderAuthorityReader,
  resolve: (cloid: Cloid, authority: OutcomeOrderAuthority) => void,
): Promise<PlaceOutcomeOrderResult> {
  if (result.status !== "unknown") return result;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const authority = await Promise.race([
        read(result.cloid, controller.signal),
        new Promise<OutcomeOrderAuthority>((resolveTimeout) => {
          timer = setTimeout(() => {
            controller.abort();
            resolveTimeout({ status: "unknown" });
          }, 2000);
        }),
      ]);
      resolve(result.cloid, authority);
      if (authority.status === "rejected") {
        return { cloid: result.cloid, status: "error", error: authority.reason };
      }
      if (authority.status === "existing") {
        return {
          cloid: result.cloid,
          status:
            authority.orderStatus === "open"
              ? "resting"
              : authority.orderStatus === "filled"
                ? "filled"
                : "accepted",
          oid: authority.oid,
        };
      }
    } catch {
      // 权威查询失败保留 unknown，下一次仍只查原 cloid。
    } finally {
      clearTimeout(timer);
    }
  }
  return result;
}
