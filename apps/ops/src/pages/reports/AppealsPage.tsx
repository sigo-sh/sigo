/**
 * 申诉队列（照 `web-ops-appeals` 稿，SIGLA-2344；PRD SIGLA-2286 §H-3，ADR-0282 §5，ADR-0283 §5）：
 * 进运营队列的 = 自动群 / 官方群处置、AutoMod 与自动待审、一切运营处置；自建群 staff 的处置由该群 admin 复核。
 * 服务端自动排除本人做过的原处置，页头告知被隐藏的条数；72 小时时限，按剩余时间升序。
 */
import { useState } from "react";

import { cn } from "@sigla/uikit";

import {
  opsErrorCode,
  type AppealQueueItemWire,
  type OpsMeWire,
  type OpsNamesWire,
} from "../../platform/opsApi";
import { actorNameOf, handleOf } from "../../platform/opsLabels";
import { opsPaths } from "../../platform/opsRouter";
import { agoLabel, timeLeftLabel, timeLeftTone } from "../../platform/opsTime";
import { useNow } from "../../platform/useNow";
import { OpsEmpty } from "../../shell/OpsEmpty";
import { OpsIcon } from "../../shell/OpsIcon";
import { OpsLink } from "../../shell/OpsLink";
import { OpsLoadMore } from "../../shell/OpsLoadMore";
import { OpsPageFrame } from "../../shell/OpsPageFrame";
import { OpsTab, OpsTabs } from "../../shell/OpsTabs";
import { Avatar } from "./detailParts";
import { appealWhereOf, outcomeLabel } from "./moderationView";
import { useAppealQueue } from "./useModeration";

const OPEN_COLS = "grid-cols-[220px_minmax(0,1fr)_220px_112px_112px]";
const DECIDED_COLS = "grid-cols-[220px_minmax(0,1fr)_220px_112px_260px]";

export function AppealsPage({ self }: { readonly self: OpsMeWire }) {
  const [tab, setTab] = useState<"open" | "decided">("open");
  const openQueue = useAppealQueue("open");
  const accepted = useAppealQueue("accepted");
  const rejected = useAppealQueue("rejected");
  const open = tab === "open";
  const sources = open ? [openQueue] : [accepted, rejected];
  const pending = sources.some((query) => query.isPending);
  const failed = sources.find((query) => query.isError);
  const names: OpsNamesWire = mergeNames(sources.map((query) => query.data?.names));
  const rows = open
    ? [...(openQueue.data?.appeals ?? [])].sort((a, b) => a.slaRemainingMs - b.slaRemainingMs)
    : [...(accepted.data?.appeals ?? []), ...(rejected.data?.appeals ?? [])].sort(
        (a, b) => Date.parse(b.decidedAt ?? b.createdAt) - Date.parse(a.decidedAt ?? a.createdAt),
      );
  const hidden = openQueue.data?.hiddenCount ?? 0;
  const openCount = openQueue.data?.total;

  return (
    <OpsPageFrame operator={self} title="Appeals">
      <div className="px-page-x flex shrink-0 items-center gap-4 pt-1 pb-3">
        <OpsTabs label="Appeal status" value={open ? "open" : "decided"} onValueChange={setTab}>
          <OpsTab value="open">
            Open
            {openCount !== undefined && openCount > 0 && (
              <span className="text-caption text-muted-foreground font-mono">{openCount}</span>
            )}
          </OpsTab>
          <OpsTab value="decided">Decided</OpsTab>
        </OpsTabs>
        <span className="flex-1" />
        <span className="text-label text-muted-foreground">
          {open
            ? "72-hour response target · soonest deadline first"
            : "Kept for 1 year after the decision"}
        </span>
      </div>
      {open && hidden > 0 && (
        <div
          role="note"
          data-testid="appeals-hidden"
          className="text-label rounded-container mx-page-x bg-fill-3 mb-3 flex shrink-0 items-center gap-2 px-3 py-2"
        >
          <OpsIcon
            name="eyeOff"
            size={14}
            strokeWidth={2}
            className="text-muted-foreground shrink-0"
          />
          <span>
            {hidden === 1
              ? "1 appeal is hidden because you made the original decision. Another operator will review it."
              : `${String(hidden)} appeals are hidden because you made the original decision. Another operator will review them.`}
          </span>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {pending ? (
          <p className="text-label text-muted-foreground px-page-x py-6">Loading appeals…</p>
        ) : failed !== undefined ? (
          <p className="text-label text-destructive px-page-x py-6">
            Couldn’t load appeals ({opsErrorCode(failed.error)}).
          </p>
        ) : rows.length === 0 ? (
          <OpsEmpty
            icon={<OpsIcon name="check" size={20} />}
            title={open ? "No open appeals" : "No decisions yet"}
            body={
              open
                ? "Appeals on Sigla, AutoMod and auto-hold actions show up here."
                : "Decided appeals stay here for a year."
            }
          />
        ) : (
          <div role="table" aria-label="Appeals">
            <div
              role="row"
              className={cn(
                "text-caption text-muted-foreground bg-card px-page-x min-h-row-dense sticky top-0 z-[2] grid items-center gap-x-4 shadow-[inset_0_-1px_0_var(--color-hair)]",
                open ? OPEN_COLS : DECIDED_COLS,
              )}
            >
              <span role="columnheader">Appellant</span>
              <span role="columnheader">Action appealed</span>
              <span role="columnheader">Decided by</span>
              <span role="columnheader">Appealed</span>
              <span role="columnheader" className="text-right">
                {open ? "Time left" : "Decision"}
              </span>
            </div>
            {rows.map((appeal) => (
              <AppealRow key={appeal.appealId} appeal={appeal} names={names} open={open} />
            ))}
            <OpsLoadMore
              shown={rows.length}
              total={sources.reduce((sum, query) => sum + (query.data?.total ?? 0), 0)}
              loading={sources.some((query) => query.isFetchingNextPage)}
              onLoadMore={() => {
                for (const query of sources) if (query.hasNextPage) void query.fetchNextPage();
              }}
            />
            <p className="text-caption text-muted-foreground px-page-x pt-3 pb-6">
              Group staff decisions in self-built groups are appealed to that group’s admins, not
              here.
            </p>
          </div>
        )}
      </div>
    </OpsPageFrame>
  );
}

function mergeNames(parts: readonly (OpsNamesWire | undefined)[]): OpsNamesWire {
  const merged: OpsNamesWire = { users: {}, groups: {}, operators: {} };
  for (const part of parts) {
    if (part === undefined) continue;
    Object.assign(merged.users, part.users);
    Object.assign(merged.groups, part.groups);
    Object.assign(merged.operators, part.operators);
  }
  return merged;
}

function AppealRow({
  appeal,
  names,
  open,
}: {
  readonly appeal: AppealQueueItemWire;
  readonly names: OpsNamesWire;
  readonly open: boolean;
}) {
  const now = useNow();
  const deadline = Date.parse(appeal.slaDueAt);
  const tone = timeLeftTone(deadline, now, 24 * 60);
  const who = handleOf(names, appeal.appellantId);
  const via =
    appeal.disposition.source === "system"
      ? "Automated"
      : appeal.disposition.reportId !== null
        ? "Ops console · from a report"
        : "Ops console";
  return (
    <div
      role="row"
      data-testid={`appeal-row-${appeal.appealId}`}
      className={cn(
        "px-page-x hover:bg-fill-3 grid min-h-14 items-center gap-x-4 py-2 shadow-[inset_0_-1px_0_var(--color-hair)]",
        open ? OPEN_COLS : DECIDED_COLS,
      )}
    >
      <span role="cell" className="flex min-w-0 items-center gap-2.5">
        <Avatar label={who} size="sm" />
        <OpsLink
          href={opsPaths.appeal(appeal.appealId)}
          className="text-body truncate font-medium hover:underline"
        >
          {who}
        </OpsLink>
      </span>
      <span role="cell" className="flex min-w-0 flex-col gap-0.5">
        <span className="text-body truncate">{outcomeLabel(appeal.disposition)}</span>
        <span className="text-caption text-muted-foreground truncate">
          {appealWhereOf(appeal, names)}
        </span>
      </span>
      <span role="cell" className="flex min-w-0 flex-col gap-0.5">
        <span className="text-label truncate">{actorNameOf(names, appeal.originalActorId)}</span>
        <span className="text-caption text-muted-foreground">{via}</span>
      </span>
      <span role="cell" className="text-label text-muted-foreground">
        {agoLabel(appeal.createdAt, now)}
      </span>
      <span
        role="cell"
        className={cn(
          "text-label text-right font-mono",
          open
            ? tone === "overdue"
              ? "text-destructive"
              : tone === "soon"
                ? "text-warning"
                : "text-foreground"
            : appeal.status === "rejected"
              ? "text-muted-foreground"
              : "text-foreground",
        )}
      >
        {open
          ? timeLeftLabel(deadline, now)
          : `${appeal.status === "accepted" ? "Accepted" : "Rejected"} · ${actorNameOf(names, appeal.reviewerId ?? "")}`}
      </span>
    </div>
  );
}
