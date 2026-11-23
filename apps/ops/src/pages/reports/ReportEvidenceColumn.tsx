/**
 * 举报详情左栏（照 `web-ops-report` 稿，SIGLA-2344）：证据快照（正文、卡片、图片证据副本经 Worker 读私有 R2）、
 * 前后各 5 条上下文、用户 / 群目标的资料快照、举报原话。
 */
import { cn } from "@sigla/uikit";

import { reportEvidenceUrl, type ReportDetailWire } from "../../platform/opsApi";
import { displayNameOf, groupNameOf, handleOf } from "../../platform/opsLabels";
import { clockLabel, stampUtc } from "../../platform/opsTime";
import { OpsIcon } from "../../shell/OpsIcon";
import { Avatar, Section } from "./detailParts";
import { cardKindLabel } from "./moderationView";
import { ReasonChip } from "./ReasonChip";

export function ReportEvidenceColumn({ data }: { readonly data: ReportDetailWire }) {
  const { report, context, stats, names } = data;
  const isDm = report.targetKind === "dm_message";
  const isMessage = isDm || report.targetKind === "group_message";
  const author = report.evidence?.senderId ?? report.targetUserId;
  const authorHandle = handleOf(names, author);
  const groupName = groupNameOf(names, report.targetGroupId);
  const totalReports = Object.values(stats.reasonCounts).reduce((sum, n) => sum + (n ?? 0), 0);
  return (
    <div className="px-page-x gap-section-gap flex min-w-0 flex-1 flex-col overflow-y-auto pt-5 pb-8">
      {isMessage && report.evidence !== null && (
        <Section
          title="Evidence"
          note={`Frozen at the first report · ${stampUtc(report.evidence.reportedAt)}. Later edits and deletes don’t change it.`}
        >
          <div className="rounded-container p-panel-p flex flex-col gap-2.5 shadow-[inset_0_0_0_1px_var(--color-hair)]">
            <div className="flex gap-2.5">
              <Avatar label={displayNameOf(names, author)} />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-label">
                  <span className="font-semibold">{displayNameOf(names, author)}</span>{" "}
                  <span className="text-muted-foreground">
                    {isDm
                      ? `${authorHandle} · DM to ${handleOf(names, report.reporterId)} · ${clockLabel(report.evidence.createdAt)}`
                      : `${authorHandle} · ${groupName} · ${clockLabel(report.evidence.createdAt)}${report.evidence.editedAt === null ? "" : " · edited"}`}
                  </span>
                </span>
                <span className="text-body-lg [overflow-wrap:anywhere] whitespace-pre-wrap">
                  {report.evidence.body ?? <span className="text-muted-foreground">No text</span>}
                </span>
              </span>
            </div>
            {report.evidence.cardKind !== null && (
              <div className="bg-fill-3 rounded-control ml-[42px] flex items-center gap-3 px-3 py-2.5">
                <span className="text-caption bg-fill-2 text-muted-foreground rounded-full px-2 py-px font-medium">
                  {cardKindLabel(report.evidence.cardKind)} card
                </span>
                <span className="text-body font-semibold">{report.evidence.cardRef ?? "—"}</span>
              </div>
            )}
            {report.evidence.attachments.length > 0 && (
              <div className="ml-[42px] flex gap-2">
                {report.evidence.attachments.map((attachment) => (
                  <figure key={attachment.position} className="m-0 flex flex-col gap-1">
                    {attachment.evidenceKey === null ? (
                      <div
                        role="img"
                        aria-label={`Evidence copy ${String(attachment.position + 1)} missing`}
                        className="bg-fill-2 text-muted-foreground rounded-control flex h-[148px] w-28 items-center justify-center"
                      >
                        <OpsIcon name="image" size={20} />
                      </div>
                    ) : (
                      <img
                        src={reportEvidenceUrl(report.reportId, attachment.position)}
                        alt={`Evidence copy ${String(attachment.position + 1)} of ${String(report.evidence?.attachments.length ?? 0)}`}
                        className="bg-fill-2 rounded-control h-[148px] w-28 object-cover"
                      />
                    )}
                    <figcaption className="text-caption text-muted-foreground">
                      Copy {attachment.position + 1} ·{" "}
                      {attachment.mime.replace("image/", "").toUpperCase()}
                      {attachment.width !== null && attachment.height !== null
                        ? ` · ${String(attachment.width)}×${String(attachment.height)}`
                        : ""}
                    </figcaption>
                  </figure>
                ))}
              </div>
            )}
          </div>
        </Section>
      )}

      {isMessage && (
        <Section
          title="Context"
          note={`${String(data.radius)} before and ${String(data.radius)} after, ${isDm ? "from this DM" : "from recent history"}`}
        >
          {context.length === 0 ? (
            <p className="text-label text-muted-foreground">No context available.</p>
          ) : (
            <div className="rounded-container flex flex-col overflow-hidden shadow-[inset_0_0_0_1px_var(--color-hair)]">
              {context.map((message, index) => {
                const hit = message.id === report.targetMessageId;
                return (
                  <div
                    key={`${message.id}-${String(index)}`}
                    className={cn(
                      "min-h-row px-panel-p grid grid-cols-[44px_132px_minmax(0,1fr)_auto] items-baseline gap-x-3 py-2",
                      hit && "bg-fill",
                      index < context.length - 1 && "shadow-[inset_0_-1px_0_0_var(--color-hair)]",
                    )}
                  >
                    <span className="text-caption text-muted-foreground font-mono">
                      {message.createdAt === undefined ? "" : clockLabel(message.createdAt)}
                    </span>
                    <span className="text-label truncate font-medium">
                      {handleOf(names, message.senderId)}
                    </span>
                    <span
                      className={cn(
                        "text-body [overflow-wrap:anywhere]",
                        hit ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {message.body ?? <em>Message removed or unsent</em>}
                    </span>
                    {hit ? (
                      <span className="text-caption bg-destructive/14 text-destructive rounded-full px-2 py-px font-medium">
                        Reported
                      </span>
                    ) : (
                      <span />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Section>
      )}

      {!isMessage && (
        <Section
          title={report.targetKind === "user" ? "Reported user" : "Reported group"}
          note={
            report.targetKind === "user"
              ? "Profile as it is now. User reports have no message snapshot."
              : "Group reports go to Sigla only, not to the group’s staff."
          }
        >
          <div className="rounded-container p-panel-p flex flex-col gap-3.5 shadow-[inset_0_0_0_1px_var(--color-hair)]">
            <div className="flex items-center gap-3">
              <Avatar
                label={report.targetKind === "user" ? displayNameOf(names, author) : groupName}
                size="lg"
                square={report.targetKind === "group"}
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-title font-semibold">
                  {report.targetKind === "user" ? displayNameOf(names, author) : groupName}
                </span>
                <span className="text-label text-muted-foreground">
                  {report.targetKind === "user"
                    ? `${authorHandle} · ${report.targetUserId ?? ""}`
                    : `${names.groups[report.targetGroupId ?? ""]?.origin === "user" ? "Self-built" : "Auto group"} · ${report.targetGroupId ?? ""}`}
                </span>
              </span>
            </div>
            {report.targetKind === "user" && (
              <div className="grid grid-cols-[140px_1fr] gap-x-4 gap-y-2">
                <span className="text-label text-muted-foreground">Reported in</span>
                <span className="text-label">{groupName}</span>
              </div>
            )}
          </div>
        </Section>
      )}

      <Section
        title="What reporters said"
        note={`${String(totalReports)} ${totalReports === 1 ? "report" : "reports"} · each reporter counts once`}
      >
        <div className="rounded-container flex items-start gap-3 px-[var(--spacing-panel-p)] py-2.5 shadow-[inset_0_0_0_1px_var(--color-hair)]">
          <span className="w-24 shrink-0 pt-0.5">
            <ReasonChip reason={report.reason} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className={cn("text-body", report.detail === null && "text-muted-foreground")}>
              {report.detail ?? "No details given"}
            </span>
            <span className="text-caption text-muted-foreground">
              {handleOf(names, report.reporterId)} · {clockLabel(report.createdAt)}
            </span>
          </span>
        </div>
      </Section>
    </div>
  );
}
