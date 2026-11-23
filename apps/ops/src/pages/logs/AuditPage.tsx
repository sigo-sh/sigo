/**
 * Audit 入口（照 `web-ops-audit` / `web-ops-access-log` 稿，SIGLA-2347）：同一入口下审计日志与个人数据访问日志
 * 两个页签，三个角色都只读。两个页签各自记自己的筛选。
 */
import { useState } from "react";

import type { OpsMeWire } from "../../platform/opsApi";
import { OpsPageFrame } from "../../shell/OpsPageFrame";
import { OpsTab, OpsTabs } from "../../shell/OpsTabs";
import { AccessLogView } from "./AccessLogView";
import { AuditLogView } from "./AuditLogView";
import { useOperatorCards } from "./useOpsLog";

export function AuditPage({ self }: { readonly self: OpsMeWire }) {
  const [tab, setTab] = useState<"audit" | "access">("audit");
  const cards = useOperatorCards();
  const operators = cards.data ?? [];
  return (
    <OpsPageFrame operator={self} title="Audit">
      <div className="px-page-x flex shrink-0 items-center gap-4 pt-1 pb-3">
        <OpsTabs label="Logs" value={tab} onValueChange={setTab}>
          <OpsTab value="audit">Audit log</OpsTab>
          <OpsTab value="access">Access log</OpsTab>
        </OpsTabs>
        <span className="flex-1" />
        <span className="text-label text-muted-foreground">
          Read-only for every role · kept for 1 year
        </span>
      </div>
      {tab === "audit" ? (
        <AuditLogView self={self} operators={operators} />
      ) : (
        <AccessLogView self={self} operators={operators} />
      )}
    </OpsPageFrame>
  );
}
