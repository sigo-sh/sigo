/**
 * useApprovalRunner —— 平台中立「连签编排」hook（ADR-0049 纯 headless `.` 门；JSX 渲染器回壳，ADR-0007 铁律）。
 *
 * 拥有 step 进度 state + `run()` 时序（委托纯核 `runApprovalSequence`）；授权能力 + pending/error
 * 由各壳的 mutation 经 `capability` 注入（web：approveAgent/approveBuilderFee；mobile：approveBuilderFee）。
 * 泛型 over step 类型 → web 实例化成 `ApprovalStep`、mobile 用自己的 step union，互不耦合。
 */
import { useState } from "react";

import { runApprovalSequence } from "../../domain/tradingReadiness";

export interface ApprovalCapability<TStep> {
  /** 本次要连签的授权序列（空 = 无需签，`run` 直接成功）。 */
  readonly steps: ReadonlyArray<TStep>;
  /** 执行单步授权（壳的 `mutation.mutateAsync` 包装）；抛错即中止序列。 */
  readonly approve: (step: TStep) => Promise<void>;
  /** 任一授权在飞（壳 `mutation.isPending` 聚合）。 */
  readonly isPending: boolean;
  /** 最近授权错误（壳 `mutation.error` 聚合）。 */
  readonly error: Error | null;
}

export interface ApprovalRunner<TStep> {
  /** 触发连签：按 `steps` 顺序逐签，失败即停。返回是否全部成功。 */
  readonly run: () => Promise<boolean>;
  /** 当前在签的 step（idle = null）；进度计数 = `steps.indexOf(step)`。 */
  readonly step: TStep | null;
  readonly steps: ReadonlyArray<TStep>;
  readonly isPending: boolean;
  readonly error: Error | null;
}

export function useApprovalRunner<TStep>(
  capability: ApprovalCapability<TStep>,
): ApprovalRunner<TStep> {
  const [step, setStep] = useState<TStep | null>(null);
  const run = (): Promise<boolean> =>
    runApprovalSequence(capability.steps, capability.approve, setStep);
  return {
    run,
    step,
    steps: capability.steps,
    isPending: capability.isPending,
    error: capability.error,
  };
}
