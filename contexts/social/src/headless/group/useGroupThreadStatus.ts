// 群页消息流之上的现场状态（SIGLA-2331）：处置通知横幅 / 防突袭 staff 横幅 / 输入区锁。
// 判定全在 domain 的 `groupThreadStatusOf`；这里只在有倒计时（禁言剩余 / 防突袭剩余）时每秒取一次时钟
// （外部系统同步），倒计时走完就停。
import { useEffect, useState } from "react";

import {
  groupThreadStatusOf,
  type GroupLocalAppealStatus,
  type GroupThreadStatus,
} from "../../domain/calculators/groupThreadStatus";
import type { GroupView } from "../../domain/value-objects/groupProtocol";

export function useGroupThreadStatus(
  group: GroupView | null,
  /** 本机已知的申诉状态（`useGroupAppeals().byDisposition`）。 */
  localAppeals: ReadonlyMap<string, GroupLocalAppealStatus>,
): GroupThreadStatus {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const status = groupThreadStatusOf({
    notices: group?.notices ?? [],
    timedOutUntil: group === null ? null : group.timedOutUntil,
    socialSuspended: group?.socialSuspended,
    archived: group?.archived === true,
    raid: group?.raid,
    localAppeals,
    nowMs,
  });
  const counting = status.counting;
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [counting]);
  return status;
}
