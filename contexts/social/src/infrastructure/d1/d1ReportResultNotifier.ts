// 举报人结果通知（ADR-0282 §5）：处置后写一条 `social_notifications`（kind = report_result），
// 不透露具体处置。D1 无行时不报错——通知失败不挡住举报处置。
import { newUlid } from "@sigla/shared-kernel";

import type { ReportResultNotifier } from "../../application/moderation/contentReports";
import type { SocialD1Session } from "./d1BlockRepository";

export function createD1ReportResultNotifier(db: SocialD1Session): ReportResultNotifier {
  return {
    async notify(report) {
      // 结论只给「已处理 / 未发现违规」两档，不透露具体处置（ADR-0282 §5）；带举报 ID 供壳去重（SIGLA-2329）。
      await db
        .prepare(
          `INSERT INTO social_notifications
             (user_id, notification_id, kind, group_id, subject_id, outcome, created_at)
           VALUES (?, ?, 'report_result', ?, ?, ?, ?)`,
        )
        .bind(
          report.reporterId,
          newUlid(),
          report.targetGroupId,
          report.reportId,
          report.status === "dismissed" ? "no_violation" : "actioned",
          report.resolvedAt ?? report.createdAt,
        )
        .run();
    },
  };
}
