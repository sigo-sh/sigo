// Mobile 对撤单 / 批量撤单 / 终止 TWAP 三个成品写动作的固定反馈绑定（ADR-0108 决策 6）。
//
// 这三个 action 不像 Close All 那样收 submission adapter——它们自持 mutation，`run()` 只多包一层
// 「跑没跑起来」。故壳这边负责两件事：门挡下时给既有门文案，真提交的成功/拒绝给结果 toast。
// 不接触 signer、mutation 或领域参数。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { TradingWriteAction, WriteRunAbortReason } from "@sigla/account";
import { ALL_ORDERS_CANCELED, formatReject, ORDER_CANCELED } from "@sigla/trading-kernel/headless";

import { notify } from "../../platform/feedback/feedback";
import { hapticError, hapticSuccess } from "../../platform/haptics/haptics";
import { useWriteBlockNotice } from "./useWriteBlockNotice";

/**
 * 反馈只看「跑没跑起来」与门原因，不看结果值，也不看各 context 自己的 blocker 词汇——
 * 故按最宽的成品动作形状收（SIGLA-513 起同一条通道要同时服务永续 / 现货 / Outcomes 的撤单，
 * 以及 `combineTradingWriteActions` 合成出来的跨 context 批量撤单）。
 */
type MobileWriteAction = TradingWriteAction<unknown, string>;

export interface MobileCancelFeedback {
  /** 逐笔撤单：成功即 toast，失败透出清洗后的 HL 原因。返回是否真的撤掉。 */
  cancelOrder(action: MobileWriteAction): Promise<boolean>;
  /**
   * 批量撤单。永续那半仍是单次签名 N 单；跨 context 时由
   * `combineTradingWriteActions` 并发扇出（任一子动作抛错即整体抛错 → 走失败文案，
   * 已撤掉的那部分靠列表自己缩短反映，与 web 同口径）。
   */
  cancelAllOrders(action: MobileWriteAction): Promise<boolean>;
  /** 终止 TWAP 母单（HL twapCancel）。 */
  terminateTwap(action: MobileWriteAction): Promise<boolean>;
  /**
   * 终止 Chase 会话（客户端 runner 撤残留腿并停循环）。它不是成品写动作、没有门层，
   * 故只收「跑一下」的闭包：成功 / 抛错两支，与 TWAP 同一套 toast + 触觉。
   */
  terminateChase(run: () => Promise<void>): Promise<boolean>;
}

export function useMobileCancelFeedback(): MobileCancelFeedback {
  const { i18n } = useLingui();
  const blockNotice = useWriteBlockNotice();

  /**
   * 出 toast 的同时震一次（SIGLA-641）。两者必须**同生**：震了却看不到原因，用户只知道「没成」，
   * 不知道为什么；而没 toast 的分支震了更糟——那正是白名单要挡掉的「静默乱震」。
   */
  const notifyRejected = (message: string): void => {
    notify(message, "error");
    hapticError();
  };

  // 门层文案与下单同一张穷尽表（ADR-0204 决策 4）；无声档（未登录 / 差授权）的反馈是
  // action 弹的登录 / 说明 sheet——既不 toast 也不震（「sheet 开 / 关」属明确不给触觉的一类）。
  const notifyBlocked = (reason: WriteRunAbortReason<unknown> | undefined): void => {
    const notice = blockNotice(reason);
    if (notice === null) return;
    notify(notice.message, notice.severity);
    hapticError();
  };

  const runWithFeedback = async (
    run: MobileWriteAction["run"],
    onSuccess: () => string,
    onFailure: (reason: string) => string,
  ): Promise<boolean> => {
    try {
      const outcome = await run();
      if (!outcome.ran) {
        notifyBlocked(outcome.reason);
        return false;
      }
      notify(onSuccess(), "success");
      hapticSuccess();
      return true;
    } catch (error) {
      const reason =
        error instanceof Error ? formatReject(error.message, i18n) : i18n._(msg`Unknown error`);
      notifyRejected(onFailure(reason));
      return false;
    }
  };

  return {
    cancelOrder: (action) =>
      runWithFeedback(
        action.run,
        () => i18n._(ORDER_CANCELED),
        (reason) => i18n._(msg({ message: `Couldn't cancel the order: ${ph({ reason })}` })),
      ),
    cancelAllOrders: (action) =>
      runWithFeedback(
        action.run,
        () => i18n._(ALL_ORDERS_CANCELED),
        (reason) => i18n._(msg({ message: `Couldn't cancel the orders: ${ph({ reason })}` })),
      ),
    terminateTwap: (action) =>
      runWithFeedback(
        action.run,
        () => i18n._(msg`TWAP terminated`),
        (reason) => i18n._(msg({ message: `Couldn't terminate the TWAP: ${ph({ reason })}` })),
      ),
    terminateChase: (run) =>
      runWithFeedback(
        () => run().then(() => ({ ran: true as const, result: undefined })),
        () => i18n._(msg`Chase order terminated`),
        (reason) =>
          i18n._(msg({ message: `Couldn't terminate the chase order: ${ph({ reason })}` })),
      ),
  };
}
