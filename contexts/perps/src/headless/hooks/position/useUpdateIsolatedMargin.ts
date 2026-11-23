/**
 * useUpdateIsolatedMargin —— 逐仓加/减保证金写路径 hook（HL `updateIsolatedMargin`）。
 *
 * **平台中立**：提交并分类成交易写回执（ADR-0311，`submitMarginAdjustForReceipt` 经 account
 * `runTrackedWrite`），结果一律 resolve 为 `PerpsMarginAdjustReceipt`（永不抛）。受理后回读 account
 * 快照让 HL 权威 marginUsed/liquidationPx 刷新——回读转后台、失败只是读侧问题，不改写受理事实，
 * 也不拖住反馈（SIGLA-1231）。toast / 结果行由各壳按回执呈现。
 * 减保证金真实拒绝边界（= `max(维持保证金, 10% notional)`，HL testnet 实测）由 HL 兜底拒绝。
 */
import { useMutation } from "@tanstack/react-query";

import { useTradingSigner } from "@sigla/account";

import {
  submitMarginAdjustForReceipt,
  type MarginAdjustCommand,
  type PerpsMarginAdjustReceipt,
} from "../../../application/margin/marginAdjustReceipt";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useRefreshPerpsAccounts } from "../account/usePerpsAccountRefresh";
import { useExchangeBundle } from "../order/useExchangeRepo";

export function useUpdateIsolatedMargin() {
  const signer = useTradingSigner();
  const { isOnline } = usePerpsRuntime();
  const bundle = useExchangeBundle(signer);
  const refreshAccountReads = useRefreshPerpsAccounts();
  return useMutation<PerpsMarginAdjustReceipt, Error, MarginAdjustCommand>({
    mutationFn: (command) =>
      submitMarginAdjustForReceipt({
        command,
        isOnline,
        submission: bundle
          ? {
              updateIsolatedMargin: (market, params) =>
                bundle.repo.updateIsolatedMargin(market, params),
              signerAddress: () => bundle.writer.signerAddress(),
            }
          : undefined,
      }),
    onSuccess: (receipt) => {
      if (receipt.status !== "accepted") return;
      refreshAccountReads(["account"]).catch((error: unknown) => {
        console.error(
          "[useUpdateIsolatedMargin] account refresh after margin adjust failed",
          error,
        );
      });
    },
  });
}
