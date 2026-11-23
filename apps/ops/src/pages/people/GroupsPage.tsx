/**
 * 群查询（照 `web-ops-groups` 稿，SIGLA-2345；ADR-0278 §2、ADR-0280 §1 §4 §5、ADR-0283 §5）：
 * 三种查法分开选（Market / Group key / Group ID），只做精确匹配。市场查法下，同一群被多个市场命中合并成一行；
 * 有资格但没人加入过的自动群显示为 Virtual（没有 groupId）。取缔、归档、已删除的群照样能查到。
 * 页头 New official group 打开建官方群弹窗（SIGLA-2346）。查法与查询词写进地址（返回时还原）。
 */
import { useState, type FormEvent } from "react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Input } from "@sigla/uikit/ui/input";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { opsErrorCode, type OpsGroupListRowWire, type OpsMeWire } from "../../platform/opsApi";
import { avatarClassOf, initialsOf } from "../../platform/opsAvatar";
import { LABEL_NAME } from "../../platform/opsGroupAudit";
import { opsPaths } from "../../platform/opsRouter";
import { OpsEmpty } from "../../shell/OpsEmpty";
import { OpsIcon } from "../../shell/OpsIcon";
import { OpsLink } from "../../shell/OpsLink";
import { OpsPageFrame } from "../../shell/OpsPageFrame";
import { OpsTab, OpsTabs } from "../../shell/OpsTabs";
import { NewOfficialGroupDialog } from "./NewOfficialGroupDialog";
import {
  labelsOf,
  originLabelOf,
  STATUS_LABEL,
  statusOf,
  statusTone,
  visibilityLabelOf,
} from "./peopleView";
import { useGroupSearch, type GroupSearchBy } from "./usePeople";

const MODES: readonly { readonly by: GroupSearchBy; readonly label: string }[] = [
  { by: "market", label: "Market" },
  { by: "key", label: "Group key" },
  { by: "id", label: "Group ID" },
];

const PLACEHOLDER: Record<GroupSearchBy, string> = {
  market: "Market, e.g. BTC or perp:BTC",
  key: "Group key, e.g. asset:BTC",
  id: "Group ID, e.g. grp_01JB…",
};

const HINT: Record<GroupSearchBy, string> = {
  market: "Ticker, perp:BTC, spot:<token ID> or outcome:<ID>",
  key: "asset:<coin>, asset:spot:<token ID>, asset:hip3:<dex>:<coin> or outcome:…",
  id: "grp_ followed by 26 characters",
};

const COLS = "grid-cols-[minmax(0,1.6fr)_200px_132px_104px_88px_112px_minmax(0,1fr)]";

const TONE_PILL = {
  ok: "bg-success/14 text-success",
  bad: "bg-destructive/14 text-destructive",
  warn: "bg-warning/14 text-warning",
  muted: "bg-fill-2 text-muted-foreground",
} as const;

function initialSearch(): { by: GroupSearchBy; q: string } {
  const params = new URLSearchParams(window.location.search);
  const by = params.get("by");
  return {
    by: by === "key" || by === "id" || by === "market" ? by : "market",
    q: params.get("q") ?? "",
  };
}

export function GroupsPage({ self }: { readonly self: OpsMeWire }) {
  const [initial] = useState(initialSearch);
  const [by, setBy] = useState<GroupSearchBy>(initial.by);
  const [query, setQuery] = useState(initial.q);
  const [submitted, setSubmitted] = useState(initial.q);
  const search = useGroupSearch(by, submitted);
  const [creating, setCreating] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const q = query.trim();
    setSubmitted(q);
    // 查法与查询词进地址：从详情返回时还原这一屏。
    window.history.replaceState(
      null,
      "",
      `${opsPaths.groups}?${new URLSearchParams({ by, q }).toString()}`,
    );
  };

  const rows = search.data?.groups ?? [];
  return (
    <OpsPageFrame
      operator={self}
      title="Groups"
      actions={
        <Button type="button" variant="primary" size="small" onClick={() => setCreating(true)}>
          New official group
        </Button>
      }
    >
      <form onSubmit={submit} className="px-page-x flex shrink-0 items-center gap-3 pt-1 pb-3">
        <OpsTabs
          label="Find by"
          value={by}
          onValueChange={(next) => {
            setBy(next);
            setQuery("");
            setSubmitted("");
          }}
        >
          {MODES.map((mode) => (
            <OpsTab key={mode.by} value={mode.by}>
              {mode.label}
            </OpsTab>
          ))}
        </OpsTabs>
        <div className="w-[440px]">
          <Input
            type="search"
            variant="inside"
            size="md"
            aria-label={PLACEHOLDER[by]}
            placeholder={PLACEHOLDER[by]}
            leftIcon={<OpsIcon name="search" size={16} strokeWidth={2} />}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <span className="text-label text-muted-foreground min-w-0 truncate">{HINT[by]}</span>
      </form>
      <div data-thin-scroll className="border-hair min-h-0 flex-1 overflow-y-auto border-t">
        {submitted === "" ? (
          <OpsEmpty
            icon={<OpsIcon name="groups" size={20} />}
            title="Find a group"
            body="Look up by market, group key or group ID."
          />
        ) : search.isPending ? (
          <div className="px-page-x flex flex-col gap-2 py-4">
            {[0, 1, 2].map((index) => (
              <Skeleton key={index} className="h-[60px] w-full" />
            ))}
          </div>
        ) : search.isError ? (
          <OpsEmpty
            icon={<OpsIcon name="search" size={20} />}
            title="Couldn’t search"
            body={opsErrorCode(search.error)}
          />
        ) : rows.length === 0 ? (
          <OpsEmpty
            icon={<OpsIcon name="search" size={20} />}
            title={`No group matches “${submitted}”`}
            body={
              by === "market"
                ? "Markets that can’t be traded on Sigla have no group."
                : "Check the value. Matches are exact."
            }
          />
        ) : (
          <div role="table" aria-label="Groups">
            <div
              role="row"
              className={cn(
                "text-caption text-muted-foreground bg-card px-page-x sticky top-0 z-[2] grid min-h-(--row-dense) items-center gap-x-4 shadow-[inset_0_-1px_0_var(--color-hair)]",
                COLS,
              )}
            >
              <span role="columnheader">Group</span>
              <span role="columnheader">Origin · visibility</span>
              <span role="columnheader">Labels</span>
              <span role="columnheader">Status</span>
              <span role="columnheader" className="text-right">
                Members
              </span>
              <span role="columnheader" className="text-right">
                Messages, 24h
              </span>
              <span role="columnheader">Matched markets</span>
            </div>
            {rows.map((row) => (
              <GroupRow key={row.groupId ?? row.groupKey ?? row.name} row={row} />
            ))}
            <div className="text-caption text-muted-foreground px-page-x pt-3 pb-6">
              {by === "market"
                ? "Virtual groups are tradable markets nobody has joined yet. Any action on one creates it."
                : "Matches are exact. Taken-down and archived groups still show here."}
            </div>
          </div>
        )}
      </div>
      {creating && <NewOfficialGroupDialog onClose={() => setCreating(false)} />}
    </OpsPageFrame>
  );
}

function GroupRow({ row }: { readonly row: OpsGroupListRowWire }) {
  const status = statusOf(row.lifecycle, row.takenDown);
  const labels = labelsOf(row);
  const href =
    row.groupId === null ? opsPaths.virtualGroup(row.groupKey ?? "") : opsPaths.group(row.groupId);
  const keyLine =
    row.groupId === null
      ? `${row.groupKey ?? ""} · not created`
      : row.groupKey === null
        ? row.groupId
        : `${row.groupKey} · ${row.groupId}`;
  const markets = row.matchedMarkets.map((market) => market.label).join(", ");
  const empty = row.lifecycle === "virtual" || row.lifecycle === "deleted";
  return (
    <div
      role="row"
      className={cn(
        "px-page-x hover:bg-fill-3 grid min-h-[60px] items-center gap-x-4 py-2 shadow-[inset_0_-1px_0_var(--color-hair)]",
        COLS,
      )}
    >
      <span role="cell" className="flex min-w-0 items-center gap-2.5">
        <span
          aria-hidden="true"
          className={cn(
            "text-caption text-on-fill rounded-control flex size-7 shrink-0 items-center justify-center font-semibold",
            avatarClassOf(row.groupKey ?? row.groupId ?? row.name),
          )}
        >
          {initialsOf(row.name)}
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <OpsLink href={href} className="text-body truncate font-medium hover:underline">
            {row.name}
          </OpsLink>
          <span title={keyLine} className="text-caption text-muted-foreground truncate font-mono">
            {keyLine}
          </span>
        </span>
      </span>
      <span role="cell" className="text-label truncate">
        {originLabelOf(row.origin, row.officialGroup)} · {visibilityLabelOf(row.visibility)}
      </span>
      <span role="cell" className="flex flex-wrap gap-1">
        {labels.length === 0 ? (
          <span className="text-caption text-muted-foreground">—</span>
        ) : (
          labels.map((label) => (
            <span
              key={label}
              className={cn(
                "text-caption rounded-full px-2 py-px font-medium whitespace-nowrap",
                label === "official"
                  ? "bg-info/14 text-info"
                  : "bg-destructive/14 text-destructive",
              )}
            >
              {LABEL_NAME[label]}
            </span>
          ))
        )}
      </span>
      <span role="cell" className="text-caption">
        <span
          className={cn(
            "rounded-full px-2 py-px font-medium whitespace-nowrap",
            TONE_PILL[statusTone(status)],
          )}
        >
          {STATUS_LABEL[status]}
        </span>
      </span>
      <span role="cell" className="text-label text-right font-mono">
        {empty ? "—" : row.memberCount.toLocaleString("en-US")}
      </span>
      <span role="cell" className="text-label text-right font-mono">
        {empty ? "—" : row.messages24h.toLocaleString("en-US")}
      </span>
      <span role="cell" title={markets} className="text-label text-muted-foreground truncate">
        {markets === "" ? "—" : markets}
      </span>
    </div>
  );
}
