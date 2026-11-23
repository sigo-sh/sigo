/**
 * 下单相关读模型 hook（ADR-0323 §5 / ADR-0009）：Chase 会话投影。
 * 公式全在 domain / application，壳只格式化。
 */
import { useMemo } from "react";

import type { ChaseSession } from "../../application/order/chase/ChaseRunner";
import { ChaseOrder } from "../../domain/entities/ChaseOrder";

/** Chase 会话 + 其金融投影（已成交量 / 均价 / 状态）。 */
export interface ChaseOrderRow<M extends ChaseSession["market"]> {
  readonly session: ChaseSession<M>;
  readonly order: ChaseOrder;
}

/** Chase 会话（perps / spot 合并后的任一组）→ 逐会话投影；顺序与入参一致。 */
export function useChaseOrderRows<M extends ChaseSession["market"]>(
  sessions: ReadonlyArray<ChaseSession<M>>,
): ReadonlyArray<ChaseOrderRow<M>> {
  return useMemo(
    () => sessions.map((session) => ({ session, order: new ChaseOrder(session) })),
    [sessions],
  );
}
