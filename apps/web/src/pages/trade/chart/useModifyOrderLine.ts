/**
 * 图表拖线改单写 hook（拖动挂单线 → HL modifyOrder）。
 *
 * 纯计划器 prepareChartOrderLineModify（平台中立，留 @sigla/perps application）出 ready/noop/blocked；
 * 仅 ready 才落 exchange repo。platform-bound（与 K 线覆盖物绑定）→ 随 K 线图回壳 apps/web（ADR-0049 issue 07）。
 */
import { useMutation } from "@tanstack/react-query";

import { useModifyOrderActions, type Order, type PerpMarket } from "@sigla/perps";
import { prepareChartOrderLineModify } from "@sigla/perps/shell";

export interface ModifyOrderLineVars {
  readonly market: PerpMarket;
  readonly order: Order;
  readonly rawPrice: number;
  readonly markPrice?: string;
}

export type ModifyOrderLineResult =
  | { readonly status: "modified"; readonly oid: number }
  | { readonly status: "noop" }
  | { readonly status: "writeBlocked" }
  | {
      readonly status: "blocked";
      readonly reason:
        "unsupportedTif" | "unsupportedOrderType" | "missingMarkPrice" | "immediateTriggerRisk";
    };

export function useModifyOrderLine() {
  // 写入点已搬回 `@sigla/perps`（ADR-0108 决策 7：exchange repository 不出现在壳里）；
  // 拖线的计划裁决（noop / blocked）仍是壳侧纯函数，先算再决定要不要真发。
  const actionFor = useModifyOrderActions();

  return useMutation<ModifyOrderLineResult, Error, ModifyOrderLineVars>({
    mutationFn: async (vars) => {
      const plan = prepareChartOrderLineModify(vars);
      if (plan.status !== "ready") return plan;
      const outcome = await actionFor({
        market: vars.market,
        oid: plan.oid,
        order: plan.order,
      }).run();
      if (!outcome.ran) return { status: "writeBlocked" };
      if (outcome.result.kind === "accepted")
        return { status: "modified", oid: outcome.result.oid };
      // 拖线入口保持既有行为：内核改吐三态之前，rejected 与 unknown 都是从这里抛出去的异常。
      // 三态 UX 是 Open Orders 表内改单的纵切片（SIGLA-514 scope），不在本入口一并铺开。
      throw new Error(outcome.result.message);
    },
  });
}
