/**
 * 个人数据访问日志页签（照 `web-ops-access-log` 稿，SIGLA-2347；ADR-0283 §7）：谁、何时、打开了哪类个人数据、哪一条；
 * 只记访问不记内容。「About」= 该条举报 / 申诉的对象，由服务端按条目现查。
 */
import { useState } from "react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { opsErrorCode, type OperatorCardWire, type OpsMeWire } from "../../platform/opsApi";
import { whenUtc } from "../../platform/opsTime";
import { OpsEmpty } from "../../shell/OpsEmpty";
import { OpsIcon } from "../../shell/OpsIcon";
import { OpsLink } from "../../shell/OpsLink";
import { LogFilterBar } from "./LogFilterBar";
import {
  accessRow,
  countNote,
  defaultLogFilter,
  isFiltered,
  operatorNameOf,
  operatorRoleOf,
  type LogFilterState,
} from "./logView";
import { useAccessLog } from "./useOpsLog";

const COLS = "grid-cols-[84px_160px_220px_minmax(0,1fr)_minmax(0,0.8fr)]";

export function AccessLogView({
  self,
  operators,
}: {
  readonly self: OpsMeWire;
  readonly operators: readonly OperatorCardWire[];
}) {
  const [filter, setFilter] = useState<LogFilterState>(() => defaultLogFilter(Date.now()));
  const log = useAccessLog(filter);
  const rows = (log.data?.pages ?? []).flatMap((page) =>
    page.items.map((item) => ({
      entry: item,
      view: accessRow(item, page.names, self.role),
      who: operatorNameOf(operators, page.names, item.operatorId),
    })),
  );

  return (
    <>
      <LogFilterBar
        filter={filter}
        operators={operators}
        targetLabel="Item"
        targetPlaceholder="Report ID, appeal ID or username"
        count={log.isPending ? "" : countNote(rows.length, log.hasNextPage)}
        onChange={setFilter}
      />
      <div
        role="note"
        className="text-label bg-fill-3 rounded-container mx-page-x mb-3 flex shrink-0 items-center gap-2 px-3 py-2"
      >
        <OpsIcon name="eye" size={14} strokeWidth={2} className="text-muted-foreground shrink-0" />
        <span>
          Every time an operator opens report evidence, DM content or appeal materials, it’s
          recorded here: who, what and when. What they saw isn’t copied.
        </span>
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
            title="Couldn’t load the access log"
            body={opsErrorCode(log.error)}
          />
        ) : rows.length === 0 ? (
          isFiltered(filter) ? (
            <OpsEmpty
              icon={<OpsIcon name="search" size={20} />}
              title="No entries match these filters"
              body="Try a longer time range, or search for an exact report ID, appeal ID or username."
            />
          ) : (
            <OpsEmpty
              icon={<OpsIcon name="eye" size={20} />}
              title="No one has opened personal data yet"
              body="Opening a report, DM evidence or an appeal adds an entry here."
            />
          )
        ) : (
          <div role="table" aria-label="Access log">
            <div
              role="row"
              className={cn(
                "text-caption text-muted-foreground bg-card px-page-x sticky top-0 z-[2] grid min-h-(--row-dense) items-center gap-x-4 shadow-[inset_0_-1px_0_var(--color-hair)]",
                COLS,
              )}
            >
              <span role="columnheader">When (UTC)</span>
              <span role="columnheader">Operator</span>
              <span role="columnheader">Opened</span>
              <span role="columnheader">Item</span>
              <span role="columnheader">About</span>
            </div>
            {rows.map(({ entry, view, who }) => {
              const when = whenUtc(entry.createdAt);
              return (
                <div
                  key={entry.accessId}
                  role="row"
                  className={cn(
                    "px-page-x hover:bg-fill-3 grid min-h-[52px] items-center gap-x-4 py-2 shadow-[inset_0_-1px_0_var(--color-hair)]",
                    COLS,
                  )}
                >
                  <span role="cell" className="flex flex-col gap-0.5">
                    <span className="text-label">{when.date}</span>
                    <span className="text-caption text-muted-foreground font-mono">
                      {when.time}
                    </span>
                  </span>
                  <span role="cell" className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-label truncate font-medium">{who}</span>
                    <span className="text-caption text-muted-foreground">
                      {operatorRoleOf(operators, entry.operatorId)}
                    </span>
                  </span>
                  <span role="cell" className="flex min-w-0 items-center gap-2">
                    <OpsIcon
                      name={view.icon}
                      size={14}
                      strokeWidth={2}
                      className="text-muted-foreground shrink-0"
                    />
                    <span className="text-label">{view.kind}</span>
                  </span>
                  <span role="cell" className="flex min-w-0 flex-col gap-0.5">
                    {view.href === null ? (
                      <span className="text-label font-mono break-all">{view.item}</span>
                    ) : (
                      <OpsLink
                        href={view.href}
                        className="text-label font-mono break-all hover:underline"
                      >
                        {view.item}
                      </OpsLink>
                    )}
                    <span className="text-caption text-muted-foreground">{view.item2}</span>
                  </span>
                  <span role="cell" className="text-label min-w-0 truncate">
                    {view.about}
                  </span>
                </div>
              );
            })}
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
