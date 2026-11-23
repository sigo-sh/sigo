/**
 * usePredictionEnableTrading — 门的**执行**编排：**逐步**签 deploy/approve，每步由用户显式点一次。
 *
 * 🔴 **不借 `@sigla/account` 的连签核**（ADR-0067 Addendum 决策 2 推翻原决策 2）：`runApprovalSequence`
 * 的全部价值是「自动把 N 步串起来」，而我们现在要的恰恰相反——**用户就是排序器**。一次点击自动连签
 * 会让钱包弹窗瞬间糊脸、用户不知道自己在签什么，那正是本次改动要消除的病。故这里自持进度状态，
 * 只保留单步入口 `runStep`。（account 的连签核仍服务 HL 侧，未退役。）
 *
 * 🔴 **session 的生命周期 = 一次弹窗**（不再是「一次 `run()`」）：一次 Enable Trading = 一个
 * SecureClient，跨 deploy→approve 复用；弹窗打开时 `reset()` 起全新 session ⇒ 幂等重跑
 * （`createSecureClient` 先查 `isWalletDeployed`，不重复部署）。
 * 单步**失败不弃 session**——`createPolymarketWalletSession` 内部的 client 缓存失败即自清，
 * 原地重试自会重建，在这层再丢一次纯属多余。
 *
 * 平台中立（headless）：零 JSX、零 viem（walletClient 的构造留壳，经 `createSession` 工厂注入）。
 */
import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";

import type { PredictionSetupStep } from "../../../application/tradingGate";
import type { PolymarketWalletSession } from "../../../infrastructure/secure-client/polymarketWalletSession";

export interface UsePredictionEnableTradingInput {
  /** 要签的步骤（`usePredictionTradingGate` 的 `steps`，即缺口）。 */
  readonly steps: readonly PredictionSetupStep[];
  /** 建一个 setup 会话（壳闭包 over walletClient getter + active 地址）。每次 `reset()` 后调一次。 */
  readonly createSession: () => PolymarketWalletSession;
}

export interface PredictionEnableTradingRunner {
  /** 本次弹窗内已签成的步骤（按完成序）。 */
  readonly completed: readonly PredictionSetupStep[];
  /**
   * 该步是否已完成 = 本次签成的 **或压根不在本次缺口里**（后者 = 早就做过了，
   * 降级路径的 `deploy` 即此）。**这条「不在缺口里即已满足」是域语义，收在这里、壳不重算。**
   */
  readonly isDone: (step: PredictionSetupStep) => boolean;
  /**
   * 当前该签的那一步 = 缺口里第一个未完成的；全部签完 = `null`（壳据此显收尾按钮）。
   * 顺序判断收在这里，壳不重算。
   */
  readonly activeStep: PredictionSetupStep | null;
  /** 正在签的那一步（idle = null）——用于该步按钮的 loading 态。 */
  readonly pendingStep: PredictionSetupStep | null;
  readonly isPending: boolean;
  /** 最近一步的错误（下次 `runStep` 或 `reset` 时清）。 */
  readonly error: Error | null;
  /** 签一步；返回是否成功（失败不前进，可原地重试）。 */
  readonly runStep: (step: PredictionSetupStep) => Promise<boolean>;
  /** 重置：丢弃 session + 清进度与错误。壳在**弹窗每次打开**时调。 */
  readonly reset: () => void;
}

export function usePredictionEnableTrading({
  steps,
  createSession,
}: UsePredictionEnableTradingInput): PredictionEnableTradingRunner {
  const sessionRef = useRef<PolymarketWalletSession | null>(null);
  const [completed, setCompleted] = useState<readonly PredictionSetupStep[]>([]);

  const mutation = useMutation({
    mutationFn: (step: PredictionSetupStep) => {
      // 本次弹窗首步在此建、后续步复用（跨 deploy→approve 同一 SecureClient）。
      sessionRef.current ??= createSession();
      return sessionRef.current.runStep(step);
    },
  });

  return {
    completed,
    isDone: (step) => completed.includes(step) || !steps.includes(step),
    activeStep: steps.find((step) => !completed.includes(step)) ?? null,
    pendingStep: mutation.isPending ? mutation.variables : null,
    isPending: mutation.isPending,
    error: mutation.error,
    runStep: (step) =>
      mutation
        .mutateAsync(step)
        .then(() => {
          // 同一步重试成功不重复记账（幂等）。
          setCompleted((prev) => (prev.includes(step) ? prev : [...prev, step]));
          return true;
        })
        // 失败即停在本步：不记账、不前进；error 经 mutation 暴露给壳渲染在该步下方。
        .catch(() => false),
    reset: () => {
      sessionRef.current = null;
      setCompleted([]);
      mutation.reset();
    },
  };
}
