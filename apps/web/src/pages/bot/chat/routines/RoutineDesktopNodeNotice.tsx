// 「绑定的电脑已移除」横幅（SIGLA-2259，规格 `docs/bot/desktop-node.md` §6，ADR-0267 §2）：Routine 绑定的那台电脑被移除后
// 字段保留原 `nodeId`、`desktop` 包对这条 Routine 消失；界面上说明可以改绑或关掉。名单现取执行端列表，不另存名字。
import { useLingui } from "@lingui/react/macro";
import { AlertTriangle } from "lucide-react";

import type { DesktopNodeView } from "@sigla/execution-target";

export function RoutineDesktopNodeNotice({
  desktopNodeId,
  nodes,
}: {
  readonly desktopNodeId: string | null;
  readonly nodes: readonly Pick<DesktopNodeView, "nodeId">[];
}) {
  const { t } = useLingui();
  if (desktopNodeId === null || nodes.some((node) => node.nodeId === desktopNodeId)) return null;
  return (
    <p
      role="note"
      data-testid="routine-desktop-node-removed"
      className="bg-warning/12 text-warning rounded-control flex items-start gap-2 px-2.5 py-2"
    >
      <AlertTriangle className="mt-px size-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
      <span className="text-label leading-4">
        {t`The computer this routine was bound to was removed. Edit the routine to pick another computer or turn it off.`}
      </span>
    </p>
  );
}
