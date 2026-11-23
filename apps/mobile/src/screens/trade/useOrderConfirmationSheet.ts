// 下单确认 sheet 的结算 seam（ADR-0233，永续 / 现货共用）—— 门 / 确认 / in-flight / 真提交仍全在各 context
// 成品写动作的 `run()` 里（ADR-0108）；本 hook 只负责：呈现功能自持的确认 sheet、把用户的「确认」恰好一次
// 回接给 run，并在 run 落地后收起 sheet、等它原生关闭完成。
//
// 结算口径：「确认」点击与 sheet 结果（划走 / 遮罩 / 返回键 / 让位 / 卸载 / 呈现失败 / 谢绝）谁先到算谁；确认后
// sheet 留场转 spinner，直到 run 落地才收，那之后的 sheet 结果不再改判。票据身份（账户 × 市场）一变当场作废在场
// 确认，离场动画期间再点「确认」也不提交旧意图。确认 sheet 的离场也算本次动作：关闭完成前的重复下单被吞。
import { useEffect, useRef } from "react";

import { useSheetWith, type SheetOutcome, type SubjectSheet } from "../../ui";

/** 确认 sheet 的主体：冻结的确认载荷 + 用户点「确认」的回接（恰好生效一次，之后的点击无操作）。 */
export interface OrderConfirmRequest<P> {
  readonly pending: P;
  readonly confirm: () => void;
}

export interface OrderConfirmationSheet<P> {
  /** 确认 sheet 的控制器，交给同一面里声明的确认 sheet。 */
  readonly confirmSheet: SubjectSheet<OrderConfirmRequest<P>, void>;
  /** 交给成品写动作的确认回调（`requestConfirmation`）。 */
  readonly requestConfirmation: (pending: P) => Promise<boolean>;
  /**
   * 跑一次提交：`action` 落地后先 `onLanded`（结果交给 presenter——它在 sheet 仍开着时订阅 idle，结果等 sheet
   * 退出才露面），再收起本次开过的确认 sheet，原生关闭完成后才落定。上一次（含确认 sheet 离场）未完时的重复
   * 调用被吞，落定为 `undefined`。`action` 抛错时同样收起 sheet，不留转圈的确认页。
   */
  readonly runWithConfirmation: <O>(
    action: () => Promise<O>,
    onLanded: (outcome: O) => void,
  ) => Promise<O | undefined>;
}

export function useOrderConfirmationSheet<P>({
  interactionIdentity,
}: {
  /** 票据身份（账户 × 市场）：变了 ⇒ 在场的确认作废，旧意图不得在新上下文里被确认提交。 */
  readonly interactionIdentity: string;
}): OrderConfirmationSheet<P> {
  const confirmSheet = useSheetWith<OrderConfirmRequest<P>>();
  // 本次 run 呈现过的确认 sheet 的结果 Promise（原生关闭完成才结算）；run 落地后据它收起并等离场。
  const confirmationClosed = useRef<Promise<SheetOutcome<void>> | null>(null);
  const actionRunning = useRef(false);
  // 在场确认请求的裁决口（未裁决时非 null）：身份切换时当场判「未确认」，不等原生关闭完成。
  const decideConfirmation = useRef<((confirmed: boolean) => void) | null>(null);

  // 身份切换（换市场 / 换账户）⇒ 当场作废在场的确认再请 sheet 离场：旧确认页在离场动画里仍可见，
  // 这期间点「确认」也不得提交旧意图。cleanup 同时覆盖卸载。
  const { cancel: cancelConfirmation } = confirmSheet.controller;
  useEffect(
    () => () => {
      decideConfirmation.current?.(false);
      cancelConfirmation();
    },
    [cancelConfirmation, interactionIdentity],
  );

  const requestConfirmation = (pending: P) =>
    new Promise<boolean>((resolve) => {
      let decided = false;
      const decide = (confirmed: boolean) => {
        if (decided) return;
        decided = true;
        if (decideConfirmation.current === decide) decideConfirmation.current = null;
        resolve(confirmed);
      };
      decideConfirmation.current = decide;
      confirmationClosed.current = confirmSheet
        .present({ pending, confirm: () => decide(true) })
        .then((outcome) => {
          decide(false);
          return outcome;
        });
    });

  // 取走本次 run 开过的确认 sheet 的结果 Promise（经函数读 ref：action 期间 `requestConfirmation` 会改写它）。
  const takeConfirmationClosed = (): Promise<SheetOutcome<void>> | null => {
    const closed = confirmationClosed.current;
    confirmationClosed.current = null;
    return closed;
  };

  const runWithConfirmation = async <O>(
    action: () => Promise<O>,
    onLanded: (outcome: O) => void,
  ): Promise<O | undefined> => {
    if (actionRunning.current) return undefined;
    actionRunning.current = true;
    confirmationClosed.current = null;
    try {
      const outcome = await action();
      onLanded(outcome);
      return outcome;
    } finally {
      // 只收本次 run 自己开过的确认 sheet（门 sheet 归门宿主，别人的 sheet 不碰）；已离场则是无操作。
      const closed = takeConfirmationClosed();
      if (closed !== null) {
        confirmSheet.controller.confirm();
        await closed;
      }
      actionRunning.current = false;
    }
  };

  return { confirmSheet, requestConfirmation, runWithConfirmation };
}
