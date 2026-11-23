/**
 * 改杠杆、切保证金模式的成品语义写动作（调逐仓保证金归 `useAdjustMarginAction`）。
 * `run()` 落地 `PerpsTradingModeReceipt`（ADR-0311：内核提交并分类，壳只按 code 出文案）。
 */
import {
  useTradingWriteIntent,
  type TradingWriteAction,
  type WriteActionVerdict,
} from "@sigla/account";
import { createTradingWriteAction } from "@sigla/account/server";
import type { Address } from "@sigla/shared-kernel";

import type { PerpsTradingModeReceipt } from "../../application/margin/tradingModeReceipt";
import type { TradingModeUpdateCommand } from "../../application/margin/tradingModeUpdate";
import type { PerpMarket } from "../../domain/entities/PerpMarket";
import type { MarginMode } from "../../domain/entities/Position";
import { useUpdateLeverage } from "../hooks/position/useUpdateLeverage";

/**
 * `awaitingConfirmation`（SIGLA-498）：上一次写没拿到确定 ack，正按 `(user, coin)` 的权威
 * 投影 reconcile。收敛前不提供可提交 CTA——盲重试可能把同一个 action 打第二遍。
 */
export type AccountSettingBlocker = "unchanged" | "invalidValue" | "awaitingConfirmation";
export type PerpsAccountSettingAction<TResult> = TradingWriteAction<TResult, AccountSettingBlocker>;

function useSettingAction<TResult>(
  verdict: WriteActionVerdict<TResult, AccountSettingBlocker>,
  isPending: boolean,
): PerpsAccountSettingAction<TResult> {
  const intent = useTradingWriteIntent();
  return createTradingWriteAction({
    gateKind: intent.gateKind,
    guard: intent.guard,
    captureReadiness: intent.captureReadiness,
    verdict,
    isPending,
  });
}

export function useUpdateLeverageAction(input: {
  readonly address: Address | undefined;
  readonly market: PerpMarket;
  readonly leverage: number | null;
  readonly currentLeverage: number;
}): PerpsAccountSettingAction<PerpsTradingModeReceipt> {
  const update = useUpdateLeverage(input.address, input.market);
  const command =
    input.leverage === null
      ? null
      : ({ kind: "leverage", leverage: input.leverage } satisfies TradingModeUpdateCommand);
  const verdict: WriteActionVerdict<PerpsTradingModeReceipt, AccountSettingBlocker> =
    command === null
      ? { canRun: false, reason: "invalidValue", attemptable: false }
      : // 未确认的写压过「值没变」：还没 reconcile 完就是不能再发，与选了什么值无关。
        update.awaitingConfirmation
        ? { canRun: false, reason: "awaitingConfirmation", attemptable: false }
        : command.leverage === input.currentLeverage
          ? { canRun: false, reason: "unchanged", attemptable: false }
          : { canRun: true, run: () => update.submit(command) };
  return useSettingAction(verdict, update.isPending);
}

export function useMarginModeAction(input: {
  readonly address: Address | undefined;
  readonly market: PerpMarket;
  readonly marginMode: MarginMode;
  /** 当前权威模式；选择等于它即 `unchanged`，与改杠杆同一判据（SIGLA-498）。 */
  readonly currentMarginMode: MarginMode;
}): PerpsAccountSettingAction<PerpsTradingModeReceipt> {
  const update = useUpdateLeverage(input.address, input.market);
  const command = {
    kind: "marginMode",
    marginMode: input.marginMode,
  } satisfies TradingModeUpdateCommand;
  const verdict: WriteActionVerdict<PerpsTradingModeReceipt, AccountSettingBlocker> =
    update.awaitingConfirmation
      ? { canRun: false, reason: "awaitingConfirmation", attemptable: false }
      : input.marginMode === input.currentMarginMode
        ? { canRun: false, reason: "unchanged", attemptable: false }
        : { canRun: true, run: () => update.submit(command) };
  return useSettingAction(verdict, update.isPending);
}
