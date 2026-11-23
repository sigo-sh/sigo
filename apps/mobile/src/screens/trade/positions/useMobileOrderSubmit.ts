import { useLingui } from "@lingui/react/macro";

import { useReverseActions, type PerpMarket, type Position } from "@sigla/perps";
import { formatOrderFeedback } from "@sigla/perps/shell";

import { useWriteReceiptPresenter } from "../useWriteReceiptPresenter";

export interface SubmitReverseArgs {
  readonly position: Position;
  readonly market: PerpMarket;
  readonly mid: string | undefined;
}

export interface MobileOrderSubmit {
  submitReverse(args: SubmitReverseArgs): Promise<boolean>;
  readonly isSubmitting: boolean;
}

/** 免确认反手入口的壳绑定；常规平仓 sheet 直接消费对应 semantic action。 */
export function useMobileOrderSubmit(): MobileOrderSubmit {
  const { i18n } = useLingui();
  // 免确认反手没有面：结果走 toast（ADR-0204 决策 4，与其余写入口同一 presenter / 调度器）。
  const presenter = useWriteReceiptPresenter({ surface: "toast" });
  const reverseActionFor = useReverseActions();

  const submitReverse = async (args: SubmitReverseArgs): Promise<boolean> => {
    const action = reverseActionFor({
      command:
        args.mid === undefined
          ? null
          : { position: args.position, market: args.market, mid: args.mid },
    });
    const outcome = await action.run();
    if (!outcome.ran) {
      // 门挡下 / 被未决写尝试挡下：同一张穷尽文案表；`NotReady` / `NeedsEnableTrading` 的反馈是
      // action 弹的登录 / 说明 sheet，表里为无声档（「sheet 开 / 关」属明确不给触觉的一类）。
      presenter.presentBlocked(outcome.reason, action.unresolved);
      return false;
    }
    const message = formatOrderFeedback(outcome.result, i18n);
    return presenter.present(outcome.result, message) === "close";
  };

  return { submitReverse, isSubmitting: reverseActionFor.isPending };
}
