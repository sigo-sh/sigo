import { useState, useSyncExternalStore } from "react";
import { useMutation } from "@tanstack/react-query";

import {
  useTradingSigner,
  useUnresolvedWriteAttemptStore,
  type UnresolvedAttemptLedger,
} from "@sigla/account";

import type {
  OrderIntent,
  PerpsOrderReceipt,
} from "../../../application/order/submit/orderFeedback";
import { submitOrderForReceipt } from "../../../application/order/submit/orderReceipt";
import { SlidingWindowOrderRecoveryRateBudget } from "../../../application/order/submit/OrderRecoveryRateBudget";
import {
  OrderSubmitter,
  type OrderSubmissionPhase,
} from "../../../application/order/submit/OrderSubmitter";
import type { PlaceOrderVars } from "../../../domain/value-objects/orderIntent";
import type { PerpsInfoRepository } from "../../../infrastructure/PerpsInfoRepository";
import { systemOrderRecoveryScheduler } from "../../../infrastructure/SystemOrderRecoveryScheduler";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useOrderSubmissionStub } from "./orderSubmissionStub";
import { useExchangeBundle } from "./useExchangeRepo";

/**
 * #130 testnet 的 5 个样本在 949–1208ms 首次可见；1250ms 覆盖观测尾部，
 * 2500ms 是安全补查，总 deadline 3000ms 防任何单次请求无限挂起。
 */
const MEASURED_RECOVERY_POLICY = {
  queryScheduleMs: [0, 500, 1_250, 2_500],
  maxConcurrency: 2,
  deadlineMs: 3_000,
  queryWeight: 2,
} as const;

/**
 * HL REST 的共享上限是 1200 weight/min；恢复只预留 10%，其余至少 90% 留给常规读流量。
 * 模块级实例让同一 app runtime 内的所有提交共享该窗口。
 */
const ORDER_STATUS_RECOVERY_RATE_BUDGET = new SlidingWindowOrderRecoveryRateBudget({
  maxWeight: 120,
  windowMs: 60_000,
});

export function createOrderSubmitter(
  bundle: NonNullable<ReturnType<typeof useExchangeBundle>>,
  info: PerpsInfoRepository,
): OrderSubmitter {
  return new OrderSubmitter({
    session: bundle.session,
    writer: bundle.writer,
    statusReader: {
      read: (cloid) => info.getOrderAuthority(bundle.accountAddress, cloid),
    },
    scheduler: systemOrderRecoveryScheduler,
    rateBudget: ORDER_STATUS_RECOVERY_RATE_BUDGET,
    recovery: MEASURED_RECOVERY_POLICY,
  });
}

export interface OrderReceiptSubmit {
  /**
   * 提交并分类成回执（ADR-0187）：永不抛——离线 / 写口未就绪 / 抛错都折进回执。
   * `target` = 本次写的目标（ADR-0204）：回执 `unknown` 时登记为未决写尝试，补查得出结论即解除。
   */
  readonly submit: (
    vars: PlaceOrderVars,
    intent?: OrderIntent,
    target?: string,
  ) => Promise<PerpsOrderReceipt>;
  readonly isPending: boolean;
  readonly submissionPhase: OrderSubmissionPhase | null;
  /**
   * 当前会话未决写尝试的快照读视图（裁决层据此锁同一写目标、写动作据此发解除控制）：锁态读本次
   * 快照，写落回会话账本；引用随快照变化，派生值不会被 React Compiler 记成旧锁态。
   */
  readonly unresolved: UnresolvedAttemptLedger;
}

/** 当前会话的未决写尝试 store，并订阅其变化（裁决按最新锁重折）。 */
export function useUnresolvedAttemptLedger(): UnresolvedAttemptLedger {
  const attempts = useUnresolvedWriteAttemptStore();
  useSyncExternalStore(attempts.subscribe, attempts.getSnapshot, attempts.getSnapshot);
  return attempts;
}

export function useOrderSubmitOutcome(): OrderReceiptSubmit {
  const signer = useTradingSigner();
  const { info, isOnline } = usePerpsRuntime();
  const bundle = useExchangeBundle(signer);
  const stub = useOrderSubmissionStub();
  const attempts = useUnresolvedWriteAttemptStore();
  const unresolvedTargets = useSyncExternalStore(
    attempts.subscribe,
    attempts.getSnapshot,
    attempts.getSnapshot,
  );
  const [submissionPhase, setSubmissionPhase] = useState<OrderSubmissionPhase | null>(null);
  const mutation = useMutation<
    PerpsOrderReceipt,
    Error,
    {
      readonly vars: PlaceOrderVars;
      readonly intent: OrderIntent | undefined;
      readonly target: string | undefined;
    }
  >({
    mutationFn: ({ vars, intent, target }) =>
      stub
        ? stub.submit(vars, intent)
        : submitOrderForReceipt({
            vars,
            ...(intent === undefined ? {} : { intent }),
            isOnline,
            submission: bundle ? createOrderSubmitter(bundle, info) : undefined,
            onPhase: setSubmissionPhase,
            ...(target === undefined ? {} : { unresolved: { ledger: attempts, target } }),
          }),
    onSettled: () => {
      setSubmissionPhase(null);
    },
  });
  return {
    submit: (vars, intent, target) => mutation.mutateAsync({ vars, intent, target }),
    isPending: mutation.isPending,
    submissionPhase,
    unresolved: {
      register: attempts.register,
      resolve: attempts.resolve,
      concludeCloid: attempts.concludeCloid,
      latestCloid: attempts.latestCloid,
      latestAttempt: attempts.latestAttempt,
      isUnresolved: (target) => unresolvedTargets.has(target),
    },
  };
}
