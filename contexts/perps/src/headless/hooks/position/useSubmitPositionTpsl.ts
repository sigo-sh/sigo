/**
 * useSubmitPositionTpsl —— 持仓 TP/SL 提交编排（跨壳 headless，ADR-0049）。
 *
 * 只搬平台中立的「协议坍缩 + 先撤后建 + mutation」，**不搬 toast/i18n**：`submit` 返回结构化
 * `PositionTpslSubmitOutcome`（blocked / ok / rejected / unknown），各壳自行 outcome→本地化反馈。
 *
 * Entire：先撤当前 coin 旧整仓 TP/SL（size=0），再提交新 `positionTpsl` group；Fixed：纯追加不撤。
 * 撤旧成功但提交失败 → `rejected` 带 `canceledExisting:true`，壳据此提示部分失败。
 * 提交走 `OrderSubmitter.submitBatch`（与下单同一提交 / 恢复链路）：传输失败不当拒绝，按 cloid
 * 回读仍无结论 → `unknown`，壳须引导核实挂单、不劝重发。
 * 协议坍缩（assessPositionTpslDraft）+ 撤单 spec（toWholePositionTpslCancelSpecs）均既有内核。
 * web `usePositionTpsl` / mobile `useMobileOrderSubmit` 消费本 hook。
 */
import { useMutation } from "@tanstack/react-query";

import { useTradingSigner } from "@sigla/account";

import type { OrderSubmissionOutcome } from "../../../application/order/submit/OrderSubmitter";
import {
  assessPositionTpslDraft,
  type PositionTpslAssessment,
  type PositionTpslBlocker,
  type PositionTpslDraft,
  type PositionTpslGrouping,
  type PositionTpslOrderRequest,
} from "../../../application/position/PositionTpsl";
import { toWholePositionTpslCancelSpecs } from "../../../application/position/positionTpslSelectors";
import type { Order } from "../../../domain/entities/Order";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { Position } from "../../../domain/entities/Position";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useRefreshPerpsAccounts } from "../account/usePerpsAccountRefresh";
import { useExchangeBundle } from "../order/useExchangeRepo";
import { createOrderSubmitter } from "../order/useOrderSubmitOutcome";

/** 提交计划：草稿 + 上下文 + 现有挂单（撤旧用）。 */
export interface PositionTpslSubmitPlan {
  readonly position: Position;
  readonly market: PerpMarket;
  readonly draft: PositionTpslDraft;
  readonly markPrice?: string;
  readonly existingOrders: ReadonlyArray<Order>;
}

/** 结构化提交结果——壳映射为本地化反馈，headless 不 toast。 */
export type PositionTpslSubmitOutcome =
  | { readonly kind: "blocked"; readonly blocker: PositionTpslBlocker | undefined }
  | { readonly kind: "ok"; readonly canceledExisting: boolean }
  | { readonly kind: "rejected"; readonly detail: string; readonly canceledExisting: boolean }
  /** 提交后结果不明（回读仍无结论）：新 TP/SL 可能已挂上，壳引导核实挂单、不劝重发。 */
  | { readonly kind: "unknown"; readonly canceledExisting: boolean };

interface ReadyAssessment extends PositionTpslAssessment {
  readonly canSubmit: true;
  readonly grouping: PositionTpslGrouping;
  readonly orders: ReadonlyArray<PositionTpslOrderRequest>;
}

interface MutationVars {
  readonly plan: PositionTpslSubmitPlan;
  readonly assessment: ReadyAssessment;
  readonly isEntire: boolean;
}

function isReadyAssessment(assessment: PositionTpslAssessment): assessment is ReadyAssessment {
  return assessment.canSubmit && assessment.grouping !== null && assessment.orders.length > 0;
}

function toSubmitOutcome(
  outcome: OrderSubmissionOutcome,
  canceledExisting: boolean,
): PositionTpslSubmitOutcome {
  if (outcome.status === "unknown") return { kind: "unknown", canceledExisting };
  if (outcome.status === "accepted" && outcome.acceptance === "all") {
    return { kind: "ok", canceledExisting };
  }
  // 部分腿被拒（positionTpsl 组）同样按失败报——用户要的是整组 TP/SL 生效。
  const detail =
    outcome.attempts.find((attempt) => attempt.status === "rejected")?.reason ??
    (outcome.status === "rejected" ? outcome.reason : undefined);
  return { kind: "rejected", detail: detail ?? "Unknown error", canceledExisting };
}

export interface SubmitPositionTpsl {
  readonly submit: (plan: PositionTpslSubmitPlan) => Promise<PositionTpslSubmitOutcome>;
  readonly isPending: boolean;
}

export function useSubmitPositionTpsl(): SubmitPositionTpsl {
  const signer = useTradingSigner();
  const { info } = usePerpsRuntime();
  const bundle = useExchangeBundle(signer);
  const refreshAccountReads = useRefreshPerpsAccounts();

  const mutation = useMutation<PositionTpslSubmitOutcome, Error, MutationVars>({
    mutationFn: async ({ plan, assessment, isEntire }) => {
      if (!bundle) throw new Error("Trading signer not ready");

      // 仅整仓模式替换旧整仓 TP/SL（size=0）；Fixed 追加独立固定量单，不撤整仓单（可共存）。
      let canceledExisting = false;
      if (isEntire) {
        const specs = toWholePositionTpslCancelSpecs(plan.existingOrders, plan.market);
        await bundle.repo.cancelOrders(specs);
        canceledExisting = specs.length > 0;
      }

      const outcome = await createOrderSubmitter(bundle, info).submitBatch({
        grouping: assessment.grouping,
        entries: assessment.orders.map((order) => ({
          market: plan.market,
          side: order.side,
          size: order.size,
          price: order.price,
          reduceOnly: true,
          type: {
            kind: "trigger",
            triggerPrice: order.triggerPrice,
            isMarket: order.isMarket,
            tpsl: order.tpsl,
          },
        })),
      });
      return toSubmitOutcome(outcome, canceledExisting);
    },
    onSettled: () => {
      void refreshAccountReads(["openOrders"]);
    },
  });

  const submit = async (plan: PositionTpslSubmitPlan): Promise<PositionTpslSubmitOutcome> => {
    const assessment = assessPositionTpslDraft(plan.draft, {
      position: plan.position,
      market: plan.market,
      ...(plan.markPrice !== undefined ? { markPrice: plan.markPrice } : {}),
    });
    if (!isReadyAssessment(assessment)) {
      return { kind: "blocked", blocker: assessment.blockers[0] };
    }
    return mutation.mutateAsync({ plan, assessment, isEntire: plan.draft.mode === "entire" });
  };

  return { submit, isPending: mutation.isPending };
}
