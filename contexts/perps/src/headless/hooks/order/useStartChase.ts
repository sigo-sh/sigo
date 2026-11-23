import { useMutation } from "@tanstack/react-query";

import { useTradingSigner } from "@sigla/account";

import type { PerpsOrderReceipt } from "../../../application/order/submit/orderFeedback";
import { startChaseForReceipt } from "../../../application/order/submit/orderReceipt";
import type { ChaseOrderVars } from "../../../domain/value-objects/orderIntent";
import { useChaseRunner } from "../../providers/chaseRunnerContext";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useOrderSubmissionStub } from "./orderSubmissionStub";
import { useExchangeBundle } from "./useExchangeRepo";
import { useUnresolvedAttemptLedger } from "./useOrderSubmitOutcome";

export interface StartChase {
  /** 启动追价并分类成回执（ADR-0187）：永不抛。`target` 见 `OrderReceiptSubmit.submit`。 */
  readonly start: (vars: ChaseOrderVars, target?: string) => Promise<PerpsOrderReceipt>;
  readonly isPending: boolean;
}

export function useStartChase(): StartChase {
  const runner = useChaseRunner();
  const { isOnline } = usePerpsRuntime();
  const bundle = useExchangeBundle(useTradingSigner());
  const stub = useOrderSubmissionStub();
  const attempts = useUnresolvedAttemptLedger();
  const mutation = useMutation<
    PerpsOrderReceipt,
    Error,
    { readonly vars: ChaseOrderVars; readonly target: string | undefined }
  >({
    mutationFn: ({ vars, target }) =>
      stub?.startChase
        ? stub.startChase(vars)
        : startChaseForReceipt({
            vars,
            isOnline,
            runner,
            ...(bundle ? { signerAddress: () => bundle.writer.signerAddress() } : {}),
            ...(target === undefined ? {} : { unresolved: { ledger: attempts, target } }),
          }),
  });
  return {
    start: (vars, target) => mutation.mutateAsync({ vars, target }),
    isPending: mutation.isPending,
  };
}
