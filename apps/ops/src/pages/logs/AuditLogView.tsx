/**
 * 审计日志页签（照 `web-ops-audit` 稿，SIGLA-2347；ADR-0283 §7）：三个角色只读，按人 / 目标 / 时间筛，新的在上；
 * 行展开显示 Before / After 两栏。目标填群键时并入该群的群治理审计（Source 标 Group audit），主管及以上另给 Open group。
 */
import { useState } from "react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import {
  opsErrorCode,
  type OperatorCardWire,
  type OperatorWire,
  type OpsAuditPageWire,
  type OpsMeWire,
} from "../../platform/opsApi";
import { roleAtLeast } from "../../platform/opsRoles";
import { opsPaths } from "../../platform/opsRouter";
import { whenUtc } from "../../platform/opsTime";
import { OpsEmpty } from "../../shell/OpsEmpty";
import { OpsIcon } from "../../shell/OpsIcon";
import { OpsLink } from "../../shell/OpsLink";
import { LogFilterBar } from "./LogFilterBar";
import {
  countNote,
  defaultLogFilter,
  emptyRangeTitle,
  groupAuditRow,
  opsAuditRow,
  type AuditRowView,
  type LogFilterState,
} from "./logView";
import { useAuditLog } from "./useOpsLog";

const COLS = "grid-cols-[76px_92px_128px_minmax(0,1fr)_172px_minmax(0,1.1fr)_100px_28px]";

const CATEGORY_PILL = {
  bad: "bg-destructive/14 text-destructive",
  muted: "bg-fill-2 text-muted-foreground",
} as const;

function rowsOf(
  pages: readonly OpsAuditPageWire[],
  cards: readonly OperatorCardWire[],
  role: OperatorWire["role"],
): AuditRowView[] {
  return pages.flatMap((page) =>
    page.items.map((item) =>
      item.source === "group"
        ? groupAuditRow(item, page.names, role)
        : opsAuditRow(item, page.names, cards, role),
    ),
  );
}

export function AuditLogView({
  self,
  operators,
}: {
  readonly self: OpsMeWire;
  readonly operators: readonly OperatorCardWire[];
}) {
  const [filter, setFilter] = useState<LogFilterState>(() => defaultLogFilter(Date.now()));
  const [openKey, setOpenKey] = useState<string | null>(null);
  const log = useAuditLog(filter);
  const pages = log.data?.pages ?? [];
  const rows = rowsOf(pages, operators, self.role);
  const group = pages[0]?.group ?? null;
  const lead = roleAtLeast(self.role, "lead");

  return (
    <>
      <LogFilterBar
        filter={filter}
        operators={operators}
        targetLabel="Target"
        targetPlaceholder="User, group key, report or request ID"
        count={log.isPending ? "" : countNote(rows.length, log.hasNextPage)}
        onChange={setFilter}
      />
      <div
        role="note"
        className={cn(
          "text-label rounded-container mx-page-x mb-3 flex shrink-0 items-center gap-2 px-3 py-2",
          group === null ? "bg-fill-3" : "bg-info/8 ring-info/24 ring-1 ring-inset",
        )}
      >
        <OpsIcon
          name="groups"
          size={14}
          strokeWidth={2}
          className={cn("shrink-0", group === null ? "text-muted-foreground" : "text-info")}
        />
        <span className="min-w-0 flex-1">
          {group === null
            ? "Moderation inside groups, group labels, takedowns, overrides and moderators are logged in each group’s own audit. Search a group key, like asset:BTC, to include it here."
            : `${group.groupKey} is a group, so its own audit is included below, read live from the group: in-group moderation, labels, takedown, overrides and moderators.`}
        </span>
        {lead && (
          <OpsLink
            href={
              group === null
                ? opsPaths.groups
                : group.groupId === null
                  ? opsPaths.virtualGroup(group.groupKey)
                  : opsPaths.group(group.groupId)
            }
            className="text-label text-info shrink-0 font-medium whitespace-nowrap hover:underline"
          >
            {group === null ? "Find a group" : "Open group"}
          </OpsLink>
        )}
      </div>
      <div data-thin-scroll className="min-h-0 flex-1 overflow-y-auto">
        {log.isPending ? (
          <div className="px-page-x flex flex-col gap-2 py-4">
            {[0, 1, 2, 3, 4].map((index) => (
              <Skeleton key={index} className="h-[52px] w-full" />
            ))}
          </div>
        ) : log.isError ? (
          <OpsEmpty
            icon={<OpsIcon name="warning" size={20} />}
            title="Couldn’t load the audit log"
            body={opsErrorCode(log.error)}
          />
        ) : rows.length === 0 ? (
          filter.who === "anyone" && filter.target === "" ? (
            <OpsEmpty
              icon={<OpsIcon name="templates" size={20} />}
              title={emptyRangeTitle(filter.range.key)}
              body="Operator changes, suspensions, bindings, templates and platform lists show up here as soon as someone makes them."
            />
          ) : (
            <OpsEmpty
              icon={<OpsIcon name="search" size={20} />}
              title="No entries match these filters"
              body="Try a longer time range, or search for an exact user, group key, report or request ID."
            />
          )
        ) : (
          <div role="table" aria-label="Audit log">
            <div
              role="row"
              className={cn(
                "text-caption text-muted-foreground bg-card px-page-x sticky top-0 z-[2] grid min-h-(--row-dense) items-center gap-x-4 shadow-[inset_0_-1px_0_var(--color-hair)]",
                COLS,
              )}
            >
              <span role="columnheader">When (UTC)</span>
              <span role="columnheader">Source</span>
              <span role="columnheader">Operator</span>
              <span role="columnheader">Action</span>
              <span role="columnheader">Target</span>
              <span role="columnheader">Reason</span>
              <span role="columnheader">Request ID</span>
              <span role="columnheader">
                <span className="sr-only">Details</span>
              </span>
            </div>
            {rows.map((row) => (
              <AuditRow
                key={row.key}
                row={row}
                isOpen={openKey === row.key}
                onToggle={() => setOpenKey(openKey === row.key ? null : row.key)}
              />
            ))}
            {log.hasNextPage && (
              <div className="px-page-x pt-3">
                <Button
                  type="button"
                  variant="outline"
                  size="small"
                  loading={log.isFetchingNextPage}
                  onClick={() => void log.fetchNextPage()}
                >
                  Load more
                </Button>
              </div>
            )}
            <div className="text-caption text-muted-foreground px-page-x pt-3 pb-6">
              Newest first. Entries older than 1 year are deleted. Nobody can edit or remove an
              entry, including access admins.
            </div>
          </div>
        )}
      </div>
    </>
  );
}

function AuditRow({
  row,
  isOpen,
  onToggle,
}: {
  readonly row: AuditRowView;
  readonly isOpen: boolean;
  readonly onToggle: () => void;
}) {
  const when = whenUtc(row.createdAt);
  const label = `${isOpen ? "Hide" : "Show"} details for ${row.action}`;
  return (
    <div
      role="rowgroup"
      className={cn("shadow-[inset_0_-1px_0_var(--color-hair)]", isOpen && "bg-fill-3")}
    >
      <div
        role="row"
        className={cn("px-page-x hover:bg-fill-3 grid items-start gap-x-4 py-2.5", COLS)}
      >
        <span role="cell" className="flex flex-col gap-0.5">
          <span className="text-label">{when.date}</span>
          <span className="text-caption text-muted-foreground font-mono">{when.time}</span>
        </span>
        <span role="cell" className="text-caption">
          <span
            className={cn(
              "rounded-full px-2 py-px font-medium whitespace-nowrap",
              row.source === "group" ? "bg-info/14 text-info" : "bg-fill-2 text-muted-foreground",
            )}
          >
            {row.source === "group" ? "Group audit" : "Ops audit"}
          </span>
        </span>
        <span role="cell" className="flex min-w-0 flex-col gap-0.5">
          <span className="text-label truncate font-medium">{row.who}</span>
          <span className="text-caption text-muted-foreground">{row.via}</span>
        </span>
        <span role="cell" className="flex min-w-0 flex-col gap-0.5">
          <span className="text-label">{row.action}</span>
          <span className="text-caption text-muted-foreground font-mono break-all">{row.code}</span>
        </span>
        <span role="cell" className="flex min-w-0 flex-col gap-0.5">
          {row.href === null ? (
            <span className="text-label break-words">{row.target}</span>
          ) : (
            <OpsLink href={row.href} className="text-label break-words hover:underline">
              {row.target}
            </OpsLink>
          )}
          <span className="text-caption text-muted-foreground font-mono break-all">
            {row.targetId}
          </span>
        </span>
        <span role="cell" className="flex min-w-0 flex-col items-start gap-1">
          {row.category !== null && (
            <span
              className={cn(
                "text-caption rounded-full px-2 py-px font-medium whitespace-nowrap",
                CATEGORY_PILL[row.categoryTone],
              )}
            >
              {row.category}
            </span>
          )}
          <span className="text-label text-muted-foreground">“{row.note}”</span>
        </span>
        <span
          role="cell"
          title={row.requestId}
          className="text-caption text-muted-foreground font-mono break-all"
        >
          {row.requestId.length > 12 ? `${row.requestId.slice(0, 12)}…` : row.requestId}
        </span>
        <span role="cell" className="flex justify-end">
          <Button
            type="button"
            variant="ghost"
            size="small"
            iconOnly
            aria-label={label}
            aria-expanded={isOpen}
            onClick={onToggle}
          >
            <OpsIcon name={isOpen ? "chevronUp" : "chevronDown"} size={14} strokeWidth={2} />
          </Button>
        </span>
      </div>
      {isOpen && (
        <div className="px-page-x grid grid-cols-2 gap-x-3 pb-3.5">
          <DetailPane title="Before" body={row.before} isMuted={row.beforeEmpty} />
          <DetailPane title="After" body={row.after} isMuted={false} />
        </div>
      )}
    </div>
  );
}

function DetailPane({
  title,
  body,
  isMuted,
}: {
  readonly title: string;
  readonly body: string;
  readonly isMuted: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-caption text-muted-foreground font-medium">{title}</span>
      <pre
        className={cn(
          "text-caption bg-fill-3 rounded-control m-0 px-3 py-2.5 font-mono break-all whitespace-pre-wrap",
          isMuted ? "text-muted-foreground" : "text-foreground",
        )}
      >
        {body}
      </pre>
    </div>
  );
}
