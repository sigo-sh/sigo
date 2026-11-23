import { createContext, createElement, use, type ReactNode } from "react";

import type { TradingGateKind } from "../../domain/tradingReadiness";

export interface TradingWriteIntentControl {
  /** 接收层就绪租约：中途失去就绪后即使恢复，旧确认也永久失效。 */
  readonly captureReadiness?: () => {
    readonly isCurrent: () => boolean;
    readonly release: () => void;
  };
  /**
   * 门态**只给 kind**（ADR-0108 决策 3）：`canAttempt` / `canSubmit` 是折叠工厂的内部输入，
   * 递给壳就会被拿去拼第二套 disabled。壳要门态只为文案与说明窗分支，kind 足够。
   */
  readonly gateKind: TradingGateKind;
  /** 当前意图能否继续；被拦时只触发对应门 UI，不接收也不保存原动作。 */
  readonly guard: () => boolean;
  /** 明确的 Enable Trading 入口与写意图共用同一个说明窗宿主。 */
  readonly requestEnableTrading: () => void;
  /** NotReady 的补救入口：打开壳注入的连接钱包弹窗（与顶栏「连接钱包」同一入口）。 */
  readonly connect: () => void;
}

export const TradingWriteIntentContext = createContext<TradingWriteIntentControl | null>(null);

function useTradingWriteIntentControl(): TradingWriteIntentControl {
  const control = use(TradingWriteIntentContext);
  if (control === null) {
    throw new Error("Trading write intent hooks must be used inside TradingWriteIntentProvider");
  }
  return control;
}

/** 供各业务 context 的成品写动作折叠门裁决；壳层禁止直接消费。 */
export function useTradingWriteIntent(): TradingWriteIntentControl {
  return useTradingWriteIntentControl();
}

/** 被动观察者只读取门态，不获得 guard/connect 等写入口能力。 */
export function useTradingGateKind(): TradingGateKind {
  return useTradingWriteIntentControl().gateKind;
}

/** 明确的 Enable Trading CTA 只获得打开说明流程的单一能力。 */
export function useRequestEnableTrading(): () => void {
  return useTradingWriteIntentControl().requestEnableTrading;
}

/**
 * 平台壳适配门行为的唯一入口。业务页面不得借此重建门裁决，只能消费成品写动作。
 */
export function TradingWriteIntentAdapterProvider({
  children,
  gateKind,
  guard,
  requestEnableTrading,
  connect,
  captureReadiness,
}: {
  readonly children?: ReactNode;
  readonly captureReadiness?: TradingWriteIntentControl["captureReadiness"];
  readonly gateKind: TradingGateKind;
  readonly guard: () => boolean;
  readonly requestEnableTrading: () => void;
  readonly connect: () => void;
}) {
  return createElement(
    TradingWriteIntentContext,
    {
      value: {
        gateKind,
        guard,
        requestEnableTrading,
        connect,
        ...(captureReadiness ? { captureReadiness } : {}),
      },
    },
    children,
  );
}
