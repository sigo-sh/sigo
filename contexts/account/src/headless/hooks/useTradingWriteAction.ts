/**
 * useTradingWriteAction —— 把「门 + 动作裁决 + in-flight + 确认」折叠成一个成品写动作的工厂
 * （ADR-0108 决策 1 / 3）。
 *
 * 落 account 而非 shared-kernel：门这条不变量归 account 所有，kernel 不能 import account，为绕开
 * 方向而把门结构化成泛型参数是纯粹的绕路（`account ← 交易 context` 的既有方向不变）。
 *
 * 各交易 context 用它把**每一个写按钮**包成成品 hook（一个 `disabled` + 一个 `run`），落在各自
 * `headless/actions/`；壳只消费成品，取不到门与裁决。
 */
import { useCallback, useEffect, useRef } from "react";

import {
  createTradingWriteAction,
  type TradingWriteAction,
  type WriteActionVerdict,
  type WriteRunOutcome,
} from "../../domain/trading-write/tradingWriteAction";
import { useTradingWriteIntent } from "../providers/tradingWriteIntentContext";

/** 确认环节的 seam：`required` 是决策（归 module），`request` 只负责把宿主开起来（渲染归壳）。 */
export interface WriteConfirmation {
  readonly required: boolean;
  /** 打开壳侧 dialog host；resolve(true) = 用户确认，resolve(false) = 取消。 */
  readonly request: () => Promise<boolean>;
}

export interface TradingWriteActionInput<TResult, TActionReason> {
  readonly verdict: WriteActionVerdict<TResult, TActionReason>;
  readonly isPending: boolean;
  readonly confirmation?: WriteConfirmation | undefined;
}

export function useTradingWriteAction<TResult, TActionReason>({
  verdict,
  isPending,
  confirmation,
}: TradingWriteActionInput<TResult, TActionReason>): TradingWriteAction<TResult, TActionReason> {
  const intent = useTradingWriteIntent();

  // `run()` 内跨 await 后必须按**最新**门重验（确认框停留期间授权可能失效）——闭包里的 intent 是点击
  // 那一帧的快照，故另存 ref。同一理由下 mobile 侧早有先例（submissionStateRef）。
  const latest = useRef({ intent, verdict, isPending, confirmation });
  useEffect(() => {
    latest.current = { intent, verdict, isPending, confirmation };
  });

  // disabled / reason 与逐行按钮共用同一个纯核，本 hook 只多接确认与跨 await 的门重验。
  const base = createTradingWriteAction({
    gateKind: intent.gateKind,
    guard: intent.guard,
    captureReadiness: intent.captureReadiness,
    verdict,
    isPending,
  });

  // 单一份 run 逻辑归纯核：每次点击按**最新**门 / 裁决 / pending 现折一个动作（getter 读 ref），
  // 把确认映射成 `prepare()`、接 `intent.captureReadiness`——确认后的作废判定与 SIGLA-901 同源。
  const run = useCallback(
    (): Promise<WriteRunOutcome<TResult, TActionReason>> =>
      createTradingWriteAction<TResult, TActionReason>({
        get gateKind() {
          return latest.current.intent.gateKind;
        },
        guard: () => latest.current.intent.guard(),
        get verdict() {
          return latest.current.verdict;
        },
        get isPending() {
          return latest.current.isPending;
        },
        captureReadiness: latest.current.intent.captureReadiness,
        // 不需要确认就没有 prepare 环节：直接门 → 裁决 → 提交。
        ...(latest.current.confirmation?.required === true
          ? {
              prepare: () => ({
                confirm: () => latest.current.confirmation?.request() ?? Promise.resolve(false),
                // 本 hook 没有草稿 / revision 概念：换代由 captureReadiness 与门 / 裁决复核覆盖。
                isCurrent: () => true,
              }),
            }
          : {}),
      }).run(),
    [],
  );

  return { ...base, run };
}
