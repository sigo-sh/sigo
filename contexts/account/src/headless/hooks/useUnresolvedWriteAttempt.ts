import { useState, useSyncExternalStore } from "react";

import {
  UnresolvedWriteAttempts,
  unresolvedWriteAttemptsOf,
} from "../../application/UnresolvedWriteAttempts";
import { useAccountContext } from "../providers/accountContext";

/**
 * 当前会话的未决写尝试 store（ADR-0204 决策 3）。供各交易 context 的裁决层 / 回读把它交给
 * application 层登记与解除；同一 session 恒为同一实例。无 session（未接账户会话）时退化为本挂载
 * 私有的空 store——没有 session 就到不了 Ready，也就不会有结果不明的写。
 */
export function useUnresolvedWriteAttemptStore(): UnresolvedWriteAttempts {
  const { session } = useAccountContext();
  const [detached] = useState(() => new UnresolvedWriteAttempts(undefined));
  return session ? unresolvedWriteAttemptsOf(session) : detached;
}

export interface UnresolvedWriteAttemptControl {
  /** 该写目标上有未决尝试 ⇒ 裁决须 `canRun: false`、reason `unresolvedAttempt`。 */
  readonly isUnresolved: boolean;
  /** 回执 `unknown` 时登记。 */
  readonly register: () => void;
  /** 回读得出结论，或用户确认「我已核实」。 */
  readonly resolve: () => void;
}

/** 单个写目标的未决写尝试；`target` 为 null（尚无可写目标）时恒不锁、命令空转。 */
export function useUnresolvedWriteAttempt(target: string | null): UnresolvedWriteAttemptControl {
  const attempts = useUnresolvedWriteAttemptStore();
  const targets = useSyncExternalStore(
    attempts.subscribe,
    attempts.getSnapshot,
    attempts.getSnapshot,
  );
  return {
    isUnresolved: target !== null && targets.has(target),
    register: () => {
      if (target !== null) attempts.register(target);
    },
    resolve: () => {
      if (target !== null) attempts.resolve(target);
    },
  };
}
