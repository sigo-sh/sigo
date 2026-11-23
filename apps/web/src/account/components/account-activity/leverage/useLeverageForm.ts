import { useState } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { z } from "zod";

import { useMasterAddress } from "@sigla/account";
import { writeReceiptDisposition } from "@sigla/account/shell";
import { useUpdateLeverageAction, type PerpMarket, type TradingModeSelection } from "@sigla/perps";

import { useTradingModeReceiptPresenter } from "./useTradingModeReceiptPresenter";

interface UseLeverageFormOptions {
  market: PerpMarket;
  resolved: TradingModeSelection;
  onClose: () => void;
}

interface LeverageFormState {
  draft: string;
  sliderValue: number;
  isValid: boolean;
  isPending: boolean;
  canConfirm: boolean;
}

interface LeverageFormActions {
  changeDraft: (value: string) => void;
  step: (delta: -1 | 1) => void;
  blur: () => void;
  reset: () => void;
  submit: () => void;
}

export interface LeverageForm {
  state: LeverageFormState;
  actions: LeverageFormActions;
}

function clampLeverage(leverage: number, maxLeverage: number): number {
  return Math.max(1, Math.min(maxLeverage, leverage));
}

export function useLeverageForm({
  market,
  resolved,
  onClose,
}: UseLeverageFormOptions): LeverageForm {
  const { i18n } = useLingui();
  const addr = useMasterAddress();
  const [draft, setDraft] = useState(String(resolved.leverage));
  const parsedDraft = z
    .string()
    .regex(/^\d+$/)
    .transform((value) => Number.parseInt(value, 10))
    .pipe(z.number().int().min(1).max(market.maxLeverage))
    .safeParse(draft);
  const leverage = parsedDraft.success ? parsedDraft.data : null;
  const sliderValue = clampLeverage(leverage ?? resolved.leverage, market.maxLeverage);
  const reset = (): void => setDraft(String(resolved.leverage));

  // 门 × 输入合法性 × in-flight 全在成品写动作里（ADR-0108）——与下单同一处判定。
  const leverageAction = useUpdateLeverageAction({
    address: addr,
    market,
    leverage,
    currentLeverage: resolved.leverage,
  });
  // 两段式逐字对齐官方 `Leverage change pending` → `Changed leverage`（SIGLA-1071）。
  const presenter = useTradingModeReceiptPresenter(
    leverageAction.isPending,
    i18n._(msg`Leverage change pending`),
  );

  const submit = (): void => {
    void leverageAction.run().then((outcome) => {
      if (!outcome.ran) {
        // 门在提交前失效 ⇒ 复位并关窗（run() 自己会开门 UI）。
        if (outcome.reason?.kind === "gate") {
          reset();
          onClose();
        }
        return;
      }
      // 回执由内核分类（ADR-0311）：受理关窗；未发出 / 被拒留窗可改；结果不明留窗且 CTA 由
      // awaitingConfirmation 锁住（处置归 account，壳不自判 status）。
      presenter.present(outcome.result);
      if (writeReceiptDisposition(outcome.result.status) === "close") onClose();
    });
  };

  return {
    state: {
      draft,
      sliderValue,
      isValid: leverage !== null,
      isPending: leverageAction.isPending,
      canConfirm: !leverageAction.disabled,
    },
    actions: {
      changeDraft: (value) => {
        if (!/^\d*$/.test(value)) return;
        // 前导零后再键入数字整拒，停在 `0`（对齐官方，SIGLA-1314）。
        if (/^0\d+$/.test(value)) return;
        if (value !== "" && Number.parseInt(value, 10) > market.maxLeverage) return;
        setDraft(value);
      },
      step: (delta) => setDraft(String(clampLeverage(sliderValue + delta, market.maxLeverage))),
      blur: () =>
        setDraft(
          String(
            leverage === null
              ? draft === ""
                ? resolved.leverage
                : clampLeverage(Number.parseInt(draft, 10), market.maxLeverage)
              : leverage,
          ),
        ),
      reset,
      submit,
    },
  };
}
