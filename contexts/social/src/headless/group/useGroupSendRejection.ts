// 群 Not sent 行的现场计划（SIGLA-2328）：拒绝码 → 动作，外加 Retry 倒计时的秒级时钟。
// 判定全在 domain 的 `groupSendRejectionPlanOf`；这里只在倒计时未到 0 时每秒取一次时钟（外部系统同步），到 0 就停。
import { useEffect, useState } from "react";

import type { ThreadSendRejection } from "../../application/group/send/groupOutgoing";
import {
  groupSendRejectionPlanOf,
  type GroupSendRejectionPlan,
} from "../../domain/calculators/groupSendRejection";

export function useGroupSendRejection(
  rejection: ThreadSendRejection,
  hasImages: boolean,
): GroupSendRejectionPlan {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const plan = groupSendRejectionPlanOf(rejection, { hasImages }, nowMs);
  const counting = plan.retry !== null && !plan.retry.ready;
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [counting]);
  return plan;
}
