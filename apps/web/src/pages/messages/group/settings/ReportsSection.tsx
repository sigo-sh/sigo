// 群设置 · Reports（moderator+，自建群；照 `web-group-settings-reports` / `-appeals` 稿）：Open / Handled / Appeals（admin+）。
//  * Open：按目标聚合的举报卡（内核 `groupReportCardsOf`）——证据快照、人数、原因分布、匿名备注（Reporter n）、处理动作；
//    处置成功后把这张卡上的举报一起结案；优先类（scam / impersonation / illegal）staff 处理后进 Handled，Sigla 继续复核。
//  * Handled：近 30 天处理过的，优先类标 Sigla still reviewing。Appeals 见 `AppealsList`。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";
import { MoreHorizontal, ShieldAlert } from "lucide-react";

import {
  useAgoLabel,
  useGroupReports,
  useReasonLabel,
  type GroupAdmin,
  type GroupReportCard,
  type GroupReportView,
  type GroupSettingsAbilities,
  type GroupView,
  type useGroupAppealReview,
} from "@sigla/social";
import { groupReportTargetOf } from "@sigla/social/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { toast } from "@sigla/uikit/ui/sonner";

import { useDmPeer } from "@/platform/social/useDmPeer";

import { AppealsList } from "./AppealsList";
import { MemberSanctionDialog, type MemberSanction } from "./MemberSanctionDialog";
import { PeerAvatar } from "./PeerAvatar";

export type ReportsTab = "open" | "handled" | "appeals";

type GroupReports = ReturnType<typeof useGroupReports>;

export function ReportsSection({
  selfId,
  group,
  ability,
  admin,
  tab,
  onTab,
  open,
  cards,
  appeals,
}: {
  readonly selfId: string;
  readonly group: GroupView;
  readonly ability: GroupSettingsAbilities;
  readonly admin: GroupAdmin;
  readonly tab: ReportsTab;
  readonly onTab: (tab: ReportsTab) => void;
  /** Open 分区由面板根拉（左栏计数也用它）。 */
  readonly open: GroupReports;
  /** Open 分区的举报卡（面板根已按目标聚合，左栏计数同一份）。 */
  readonly cards: readonly GroupReportCard[];
  readonly appeals: ReturnType<typeof useGroupAppealReview>;
}) {
  const { t, i18n } = useLingui();
  const handled = useGroupReports(selfId, group.groupId, tab === "handled", "handled");
  const tabs: readonly { key: ReportsTab; label: string; count: number }[] = [
    { key: "open", label: t({ message: "Open", context: "report-status" }), count: cards.length },
    { key: "handled", label: t`Handled`, count: 0 },
    ...(ability.canReviewAppeals
      ? [{ key: "appeals" as const, label: t`Appeals`, count: appeals.appeals.length }]
      : []),
  ];
  const intro =
    tab === "open"
      ? t`Reports stay anonymous: you see how many people reported, why, and their notes, but not who. Scam, impersonation and illegal reports also go to Sigla.`
      : tab === "handled"
        ? t`Reports handled in the last 30 days.`
        : t`Members can appeal a staff decision once, within 7 days. Appeals go to an admin who didn’t make the decision, so you won’t see appeals about your own. Approving reverses the decision right away.`;
  return (
    <div className="flex flex-col gap-4" data-testid="group-settings-reports">
      <div role="tablist" aria-label={t`Reports`} className="flex gap-1">
        {tabs.map((item) => (
          <Button
            key={item.key}
            type="button"
            role="tab"
            size="small"
            aria-selected={tab === item.key}
            variant="ghost"
            data-testid={`group-settings-reports-tab-${item.key}`}
            className={cn(
              "px-3 font-medium",
              tab === item.key ? "bg-fill-2 text-foreground" : "text-muted-foreground",
            )}
            onClick={() => onTab(item.key)}
          >
            {item.label}
            {item.count > 0 && (
              <span className="text-caption bg-info text-on-fill flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-semibold">
                {i18n.number(item.count)}
              </span>
            )}
          </Button>
        ))}
      </div>
      <span className="text-label text-muted-foreground">{intro}</span>
      {tab === "open" &&
        (open.loading ? (
          <span className="text-label text-muted-foreground">{t`Loading reports…`}</span>
        ) : open.error ? (
          <span className="text-label text-destructive">{t`Couldn’t load reports.`}</span>
        ) : cards.length === 0 ? (
          <span className="text-label text-muted-foreground" data-testid="group-reports-empty">
            {t`No open reports.`}
          </span>
        ) : (
          <div className="flex flex-col gap-3">
            {cards.map((card) => (
              <ReportCard
                key={card.key}
                card={card}
                group={group}
                ability={ability}
                admin={admin}
                reports={open}
              />
            ))}
          </div>
        ))}
      {tab === "handled" &&
        (handled.reports.length === 0 ? (
          <span className="text-label text-muted-foreground">
            {handled.loading ? t`Loading reports…` : t`Nothing handled in the last 30 days.`}
          </span>
        ) : (
          <ul className="border-hair rounded-container divide-hair flex flex-col divide-y border">
            {handled.reports.map((report) => (
              <HandledRow key={report.reportId} report={report} />
            ))}
          </ul>
        ))}
      {tab === "appeals" && ability.canReviewAppeals && (
        <AppealsList selfId={selfId} appeals={appeals} />
      )}
    </div>
  );
}

function Tag({
  tone,
  label,
}: {
  readonly tone: "warning" | "info" | "neutral";
  readonly label: string;
}) {
  return (
    <span
      className={cn(
        "text-caption inline-flex shrink-0 items-center rounded-full px-2 py-px font-medium",
        tone === "warning" && "bg-warning/15 text-warning",
        tone === "info" && "bg-info/15 text-info",
        tone === "neutral" && "bg-fill-2 text-muted-foreground",
      )}
    >
      {label}
    </span>
  );
}

function ReportCard({
  card,
  group,
  ability,
  admin,
  reports,
}: {
  readonly card: GroupReportCard;
  readonly group: GroupView;
  readonly ability: GroupSettingsAbilities;
  readonly admin: GroupAdmin;
  readonly reports: GroupReports;
}) {
  const { t, i18n } = useLingui();
  const navigate = useNavigate();
  const { locale } = useParams({ from: "/$locale" });
  const reasonLabel = useReasonLabel();
  const [nowMs] = useState(() => Date.now());
  const ago = useAgoLabel(nowMs);
  const { userId: authorId, isMessage } = groupReportTargetOf(card);
  const author = useDmPeer(authorId);
  const handle = author.user?.username ? `@${author.user.username}` : author.name;
  const [sanction, setSanction] = useState<MemberSanction | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const topReason = card.reasons[0]?.reason ?? "other";
  const channel = group.channels.find((item) => item.channelId === card.targetChannelId);
  const count = card.reportIds.length;
  const where =
    isMessage && card.evidence !== null
      ? `${channel === undefined ? "" : `#${channel.name} · `}${i18n.date(
          new Date(card.evidence.createdAt),
          { hour: "2-digit", minute: "2-digit" },
        )}`
      : author.name;

  const closeAll = async (status: "resolved" | "dismissed") => {
    for (const reportId of card.reportIds) {
      const error = await reports.resolve(reportId, status);
      if (error !== null && error !== "OPS_REVIEW_REQUIRED") {
        toast.error(t`Couldn’t update this report. Try again.`);
        return;
      }
    }
    toast.success(status === "dismissed" ? t`Marked no violation.` : t`Report handled.`);
  };
  const run = async (key: string, action: () => Promise<void>) => {
    setBusy(key);
    try {
      await action();
    } finally {
      setBusy(null);
    }
  };
  const moderateMessage = (action: "remove" | "hold") =>
    run(action, async () => {
      if (card.evidence === null || card.targetChannelId === null) return;
      const error = await admin.moderateMessage(
        card.targetChannelId,
        card.evidence.seq,
        action,
        topReason,
      );
      if (error !== null) {
        toast.error(t`Couldn’t do that. Try again.`);
        return;
      }
      if (action === "remove") await closeAll("resolved");
      else toast.success(t`Message held for review.`);
    });
  const sanctionOf = (action: MemberSanction["action"]): MemberSanction => ({
    action,
    userId: authorId,
    handle,
    reason: topReason,
  });
  const reasonsText = card.reasons
    .map((entry) => `${reasonLabel(entry.reason)} ${i18n.number(entry.count)}`)
    .join(" · ");

  return (
    <div
      className="border-hair rounded-container relative flex flex-col gap-2.5 border p-3.5"
      data-testid={`group-report-card-${card.key}`}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <Tag
          tone="neutral"
          label={
            isMessage
              ? t({ message: "Message", context: "message-noun" })
              : card.targetKind === "group"
                ? t`Group`
                : t`User`
          }
        />
        <span className="text-label font-semibold">
          {count === 1
            ? t`1 report`
            : i18n._(msg({ message: `${ph({ count: i18n.number(count) })} reports` }))}
        </span>
        <span className="text-label text-muted-foreground">{reasonsText}</span>
        <span className="flex-1" />
        {card.priority && <Tag tone="info" label={t`Sigla reviews`} />}
      </div>
      <div className="bg-fill-3 rounded-control flex gap-2.5 px-3 py-2.5">
        <PeerAvatar avatar={author.user?.avatar} className="size-7" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-label">
            <span className="font-semibold">{handle}</span>{" "}
            <span className="text-muted-foreground">{where}</span>
          </span>
          {card.evidence?.body ? (
            <span className="text-body [overflow-wrap:anywhere]">{card.evidence.body}</span>
          ) : null}
          {card.notes.length > 0 && (
            <span className="text-label text-muted-foreground whitespace-pre-line">
              {card.notes
                .map((note) =>
                  i18n._(
                    msg({
                      message: `Reporter ${ph({ reporterNumber: note.reporterNumber })}: “${ph({ detail: note.detail })}”`,
                    }),
                  ),
                )
                .join("\n")}
            </span>
          )}
        </span>
      </div>
      <span className="text-caption text-muted-foreground">
        {count === 1
          ? i18n._(msg({ message: `Reported ${ph({ firstAt: ago(card.firstAt) })}` }))
          : i18n._(
              msg({
                message: `First reported ${ph({ firstAt: ago(card.firstAt) })} · Latest ${ph({ latestAt: ago(card.latestAt) })}`,
              }),
            )}
      </span>
      {card.priority && (
        <span className="text-caption text-warning flex gap-1.5">
          <ShieldAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          {t`Sigla reviews these reports too. Your action won’t close this report.`}
        </span>
      )}
      <div className="flex items-center gap-2">
        {isMessage ? (
          <>
            <Button
              type="button"
              size="small"
              variant="destructive"
              loading={busy === "remove"}
              disabled={busy !== null}
              data-testid="group-report-remove-message"
              onClick={() => void moderateMessage("remove")}
            >
              {t`Remove message`}
            </Button>
            <Button
              type="button"
              size="small"
              variant="outline"
              loading={busy === "hold"}
              disabled={busy !== null}
              onClick={() => void moderateMessage("hold")}
            >
              {t`Mark for review`}
            </Button>
          </>
        ) : (
          <Button
            type="button"
            size="small"
            variant="outline"
            disabled={busy !== null || authorId === ""}
            onClick={() => setSanction(sanctionOf("mute"))}
          >
            {t`Mute…`}
          </Button>
        )}
        {authorId !== "" && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size="small"
                iconOnly
                variant="outline"
                aria-label={i18n._(msg({ message: `More actions for ${ph({ handle })}` }))}
                className="text-muted-foreground"
              >
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-[236px]">
              {isMessage && (
                <DropdownMenuItem onSelect={() => setSanction(sanctionOf("mute"))}>
                  {i18n._(msg({ message: `Mute ${ph({ handle })}…` }))}
                </DropdownMenuItem>
              )}
              {ability.canRemove && (
                <>
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => setSanction(sanctionOf("kick"))}
                  >
                    {i18n._(msg({ message: `Remove ${ph({ handle })} from group…` }))}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => setSanction(sanctionOf("ban"))}
                  >
                    {i18n._(msg({ message: `Ban ${ph({ handle })}…` }))}
                  </DropdownMenuItem>
                </>
              )}
              <DropdownMenuItem
                onSelect={() =>
                  void navigate({
                    to: "/$locale/users/$userId",
                    params: { locale, userId: authorId },
                  })
                }
              >
                {t`View profile`}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <span className="flex-1" />
        <Button
          type="button"
          size="small"
          variant="ghost"
          loading={busy === "dismiss"}
          disabled={busy !== null}
          data-testid="group-report-dismiss"
          onClick={() => void run("dismiss", () => closeAll("dismissed"))}
        >
          {t`No violation`}
        </Button>
      </div>
      <MemberSanctionDialog
        sanction={sanction}
        actorRole={ability.role}
        privateGroup={group.visibility === "private"}
        onClose={() => setSanction(null)}
        onSubmit={(target, options) =>
          admin.moderateMember(
            target.userId,
            target.action === "mute" ? "timeout" : target.action,
            options,
          )
        }
        onDone={() => void closeAll("resolved")}
      />
    </div>
  );
}

function HandledRow({ report }: { readonly report: GroupReportView }) {
  const { t, i18n } = useLingui();
  const reasonLabel = useReasonLabel();
  const [nowMs] = useState(() => Date.now());
  const ago = useAgoLabel(nowMs);
  const target = useDmPeer(report.evidence?.senderId ?? report.targetUserId ?? "");
  const by = useDmPeer(report.handled?.byUserId ?? "");
  const targetHandle = target.user?.username ? `@${target.user.username}` : target.name;
  const byHandle = by.user?.username ? `@${by.user.username}` : by.name;
  const handled = report.handled;
  const title =
    report.targetKind === "group_message"
      ? i18n._(
          msg({
            message: `Message from ${ph({ targetHandle })} · ${ph({ reason: reasonLabel(report.reason) })}`,
          }),
        )
      : i18n._(
          msg({
            message: `User ${ph({ targetHandle })} · ${ph({ reason: reasonLabel(report.reason) })}`,
          }),
        );
  const when = handled === null ? "" : ago(handled.at);
  const meta =
    handled === null
      ? ""
      : handled.bySigla
        ? i18n._(msg({ message: `Handled by Sigla · ${ph({ when })}` }))
        : handled.status === "dismissed"
          ? i18n._(msg({ message: `Marked no violation by ${ph({ byHandle })} · ${ph({ when })}` }))
          : i18n._(msg({ message: `Handled by ${ph({ byHandle })} · ${ph({ when })}` }));
  return (
    <li
      className="flex items-center gap-3 py-2.5 pr-3 pl-3.5"
      data-testid={`group-report-handled-${report.reportId}`}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-body truncate">{title}</span>
        <span className="text-label text-muted-foreground">{meta}</span>
      </span>
      <Tag tone="neutral" label={handled?.status === "dismissed" ? t`No violation` : t`Handled`} />
      {report.siglaReviewing && <Tag tone="info" label={t`Sigla still reviewing`} />}
    </li>
  );
}
