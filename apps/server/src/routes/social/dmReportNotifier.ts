// 新举报通知团队（ADR-0252 §8，SIGLA-2147）：App Store 1.2 要求 24 小时内处置。
// 配置了 `SOCIAL_REPORT_WEBHOOK`（飞书自定义机器人同形）就发一条文本；未配置只写结构化日志，不阻断举报落库。
import type { DmReportNotifier } from "@sigla/social/server";

export function createDmReportNotifier(env: {
  readonly SOCIAL_REPORT_WEBHOOK?: string;
  readonly SIGLA_ENV?: string;
}): DmReportNotifier {
  return {
    async notify(report) {
      const text = [
        "[Sigla] 新私信举报待处置（24h 内）",
        `report=${report.reportId}`,
        `reason=${report.reason}`,
        `conversation=${report.targetChannelId ?? "-"}`,
        `message=${report.targetMessageId ?? "-"}`,
        `reporter=${report.reporterId}`,
        `sender=${report.targetUserId ?? "-"}`,
        `detail=${report.detail ?? "-"}`,
      ].join("\n");
      const webhook = env.SOCIAL_REPORT_WEBHOOK;
      if (webhook === undefined || webhook === "") {
        console.warn(
          JSON.stringify({
            event: "dm_report_created",
            env: env.SIGLA_ENV ?? "unknown",
            reportId: report.reportId,
            reason: report.reason,
            conversationId: report.targetChannelId,
            messageId: report.targetMessageId,
            reporterId: report.reporterId,
            senderId: report.targetUserId,
          }),
        );
        return;
      }
      const response = await fetch(webhook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ msg_type: "text", content: { text } }),
      });
      if (!response.ok) throw new Error(`report webhook http ${response.status}`);
    },
  };
}
