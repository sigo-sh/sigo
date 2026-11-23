/**
 * 绑定（照 `web-ops-bindings` 稿，SIGLA-2346；ADR-0280 §1 §2 §3 §5、ADR-0283 §5 §7）：
 * 按市场或群键查 → 命中的每个自动群一张卡（群头 + 市场绑定表）。三个写动作：
 *  * Move to group（勾选的市场改指已有群键；源群因此没有市场了 = 合并）；
 *  * Split into new group（勾选的市场改指新群键；新群先是虚群，有人加入时按模板落地）；
 *  * Merge into（整个群的绑定改指目标 + 归档 + 群头跳转）。
 * 执行前弹窗现算预览；recurring 系列的单期不能单独挪（勾选框禁用）；虚群的绑定直接写 operator 绑定、不落地；
 * 跨来源（outcome ↔ asset）拒绝。必填备注，记 ops_audit。
 */
import { useState, type FormEvent } from "react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import { Input } from "@sigla/uikit/ui/input";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { toast } from "@sigla/uikit/ui/sonner";

import {
  opsErrorCode,
  type OpsBindingGroupWire,
  type OpsBindingWire,
  type OpsMeWire,
} from "../../platform/opsApi";
import { avatarClassOf, initialsOf } from "../../platform/opsAvatar";
import { opsPaths } from "../../platform/opsRouter";
import { fullDate } from "../../platform/opsTime";
import { useGroupBindings } from "../../platform/useAutoGroupConfig";
import { OpsEmpty } from "../../shell/OpsEmpty";
import { OpsIcon } from "../../shell/OpsIcon";
import { OpsLink } from "../../shell/OpsLink";
import { OpsPageFrame } from "../../shell/OpsPageFrame";
import { BindingDialog, type BindingAction } from "./BindingDialog";

const COLS = "grid-cols-[24px_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,0.9fr)_112px_88px]";

const STATUS: Record<string, { label: string; className: string }> = {
  virtual: { label: "Virtual", className: "bg-fill-2 text-muted-foreground" },
  active: { label: "Active", className: "bg-success/14 text-success" },
  archived: { label: "Archived", className: "bg-fill-2 text-muted-foreground" },
};

/** 市场引用 → 类型说明（`perp:BTC` = 主 dex，`perp:xyz:BTC` = HIP-3）。 */
function marketKindOf(marketRef: string): string {
  const [kind, ...rest] = marketRef.split(":");
  if (kind === "perp")
    return rest.length > 1 ? `HIP-3 perp · dex ${rest[0] ?? ""}` : "Main-dex perp";
  if (kind === "spot") return "Spot";
  return "Outcome";
}

/** 群卡上的附注：为什么没自动并入锚群 / 系列规则（ADR-0280 §2）。 */
function noteOf(group: OpsBindingGroupWire): { text: string; tone: "warn" | "info" } | null {
  if (group.recurring)
    return {
      tone: "info",
      text: "Recurring outcomes get one group per series. Each new period joins this group automatically, so single periods can’t be moved. Merge the series instead.",
    };
  if (group.groupKey.startsWith("asset:hip3:"))
    return {
      tone: "warn",
      text: "HIP-3 names are set by the deployer, so this market wasn’t merged into the main group on its own. Merge it if it is the same asset.",
    };
  if (group.groupKey.startsWith("asset:spot:"))
    return {
      tone: "info",
      text: "Another token shares this name, so neither one joins the main group. Names aren’t unique on HL spot.",
    };
  return null;
}

function sourceOf(binding: OpsBindingWire, recurring: boolean): string {
  if (binding.source === "computed") return "Auto · computed, not stored yet";
  if (binding.source === "operator") return "Operator";
  return recurring ? "Auto · series" : "Auto";
}

function tradeOf(binding: OpsBindingWire, recurring: boolean): string {
  if (binding.tradable === null) return "—";
  if (binding.tradable) return "Tradable";
  return recurring ? "Settled" : "Delisted";
}

function initialQuery(): string {
  return new URLSearchParams(window.location.search).get("q") ?? "";
}

export function BindingsPage({ self }: { readonly self: OpsMeWire }) {
  const [initial] = useState(initialQuery);
  const [query, setQuery] = useState(initial);
  const [submitted, setSubmitted] = useState(initial);
  const [selection, setSelection] = useState<{
    groupKey: string;
    refs: string[];
  } | null>(null);
  const [dialog, setDialog] = useState<{
    action: BindingAction;
    source: OpsBindingGroupWire;
    refs: string[];
  } | null>(null);
  const search = useGroupBindings(submitted);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const q = query.trim();
    setSubmitted(q);
    setSelection(null);
    window.history.replaceState(
      null,
      "",
      q === ""
        ? opsPaths.bindings
        : `${opsPaths.bindings}?${new URLSearchParams({ q }).toString()}`,
    );
  };

  const groups = search.data?.groups ?? [];
  const selectedGroup =
    selection === null
      ? null
      : (groups.find((group) => group.groupKey === selection.groupKey) ?? null);
  const toggle = (group: OpsBindingGroupWire, ref: string) => {
    const refs = selection?.groupKey === group.groupKey ? selection.refs : [];
    const next = refs.includes(ref) ? refs.filter((item) => item !== ref) : [...refs, ref];
    setSelection(next.length === 0 ? null : { groupKey: group.groupKey, refs: next });
  };
  const count = selection?.refs.length ?? 0;

  return (
    <OpsPageFrame operator={self} title="Bindings">
      <form onSubmit={submit} className="px-page-x flex shrink-0 items-center gap-3 pt-1 pb-3">
        <div className="w-[440px]">
          <Input
            type="search"
            variant="inside"
            size="md"
            aria-label="Market or group key"
            placeholder="Market or group key, e.g. BTC, perp:xyz:TSLA, asset:HYPE"
            leftIcon={<OpsIcon name="search" size={16} strokeWidth={2} />}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <span className="text-label text-muted-foreground min-w-0 truncate">
          Shows every group the matching markets are bound to.
        </span>
      </form>
      {selection !== null && selectedGroup !== null && (
        <div className="mx-page-x rounded-container bg-fill-3 mb-3 flex shrink-0 items-center gap-2 py-1.5 pr-1.5 pl-3 shadow-[inset_0_0_0_1px_var(--color-hair)]">
          <span className="text-label min-w-0 flex-1 font-medium">
            {count} market{count === 1 ? "" : "s"} selected
          </span>
          <Button
            type="button"
            variant="outline"
            size="small"
            onClick={() =>
              setDialog({
                action: "move",
                source: selectedGroup,
                refs: selection.refs,
              })
            }
          >
            Move to group…
          </Button>
          <Button
            type="button"
            variant="outline"
            size="small"
            onClick={() =>
              setDialog({
                action: "split",
                source: selectedGroup,
                refs: selection.refs,
              })
            }
          >
            Split into new group…
          </Button>
          <Button type="button" variant="ghost" size="small" onClick={() => setSelection(null)}>
            Clear
          </Button>
        </div>
      )}
      <div
        data-thin-scroll
        className="border-hair px-page-x flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto border-t pt-4 pb-8"
      >
        {submitted === "" ? (
          <OpsEmpty
            icon={<OpsIcon name="bindings" size={20} />}
            title="Find a market or group"
            body="Bindings decide which group each tradable market opens. Only operators change them after a group is created."
          />
        ) : search.isPending ? (
          [0, 1, 2].map((index) => <Skeleton key={index} className="h-40 w-full shrink-0" />)
        ) : search.isError ? (
          <OpsEmpty
            icon={<OpsIcon name="search" size={20} />}
            title="Couldn’t search"
            body={opsErrorCode(search.error)}
          />
        ) : groups.length === 0 ? (
          <OpsEmpty
            icon={<OpsIcon name="search" size={20} />}
            title={`No group matches “${submitted}”`}
            body="Markets that can’t be traded on Sigla have no group."
          />
        ) : (
          <>
            {groups.map((group) => (
              <GroupCard
                key={group.groupKey}
                group={group}
                selected={selection?.groupKey === group.groupKey ? selection.refs : []}
                onToggle={(ref) => toggle(group, ref)}
                onMerge={() => setDialog({ action: "merge", source: group, refs: [] })}
              />
            ))}
            <span className="text-caption text-muted-foreground shrink-0">
              Auto bindings were resolved when the group was created and don’t follow later HL
              metadata changes. Changes here take effect right away and go to the ops audit.
            </span>
          </>
        )}
      </div>
      {dialog !== null && (
        <BindingDialog
          action={dialog.action}
          source={dialog.source}
          refs={dialog.refs}
          onCancel={() => setDialog(null)}
          onDone={(message) => {
            setDialog(null);
            setSelection(null);
            toast.success(message);
          }}
        />
      )}
    </OpsPageFrame>
  );
}

function GroupCard({
  group,
  selected,
  onToggle,
  onMerge,
}: {
  readonly group: OpsBindingGroupWire;
  readonly selected: readonly string[];
  readonly onToggle: (ref: string) => void;
  readonly onMerge: () => void;
}) {
  const status = STATUS[group.lifecycle] ?? STATUS["active"];
  const note = noteOf(group);
  const href =
    group.groupId === null ? opsPaths.virtualGroup(group.groupKey) : opsPaths.group(group.groupId);
  const meta =
    group.lifecycle === "virtual"
      ? "Not created yet"
      : `${group.memberCount.toLocaleString("en-US")} member${group.memberCount === 1 ? "" : "s"}`;
  return (
    <section
      aria-label={group.name}
      className="rounded-container flex shrink-0 flex-col overflow-hidden shadow-[inset_0_0_0_1px_var(--color-hair)]"
    >
      <div className="px-panel-p flex items-center gap-3 py-3">
        <span
          aria-hidden="true"
          className={cn(
            "text-caption text-on-fill rounded-control flex size-8 shrink-0 items-center justify-center font-semibold",
            avatarClassOf(group.groupKey),
          )}
        >
          {initialsOf(group.name)}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <OpsLink href={href} className="text-body truncate font-semibold hover:underline">
              {group.name}
            </OpsLink>
            <span
              className={cn("text-caption rounded-full px-2 py-px font-medium", status?.className)}
            >
              {status?.label}
            </span>
            {group.official && (
              <span className="text-caption bg-info/14 text-info rounded-full px-2 py-px font-medium">
                Official
              </span>
            )}
          </span>
          <span className="text-caption text-muted-foreground truncate">
            <span className="font-mono">{group.groupKey}</span> · {meta}
          </span>
        </span>
        {group.lifecycle === "active" && group.groupId !== null && (
          <Button type="button" variant="outline" size="small" onClick={onMerge}>
            Merge into…
          </Button>
        )}
      </div>
      {note !== null && (
        <div
          role="note"
          className={cn(
            "text-caption px-panel-p flex gap-2 py-2",
            note.tone === "warn" ? "bg-warning/10 text-warning" : "bg-fill-3 text-muted-foreground",
          )}
        >
          <OpsIcon name="info" size={14} strokeWidth={2} className="mt-px shrink-0" />
          <span>{note.text}</span>
        </div>
      )}
      <div role="table" aria-label={`Markets bound to ${group.name}`}>
        <div
          role="row"
          className={cn(
            "text-caption text-muted-foreground px-panel-p grid min-h-8 items-center gap-x-4 shadow-[inset_0_1px_0_var(--color-hair),inset_0_-1px_0_var(--color-hair)]",
            COLS,
          )}
        >
          <span role="columnheader">
            <span className="sr-only">Select</span>
          </span>
          <span role="columnheader">Market</span>
          <span role="columnheader">Market ref</span>
          <span role="columnheader">Source</span>
          <span role="columnheader">Bound</span>
          <span role="columnheader">Trading</span>
        </div>
        {group.bindings.length === 0 ? (
          <div role="row" className="text-caption text-muted-foreground px-panel-p py-3">
            <span role="cell">No markets bound right now.</span>
          </div>
        ) : (
          group.bindings.map((binding, index) => {
            const on = selected.includes(binding.marketRef);
            return (
              <div
                key={binding.marketRef}
                role="row"
                className={cn(
                  "px-panel-p grid min-h-11 items-center gap-x-4 py-1.5",
                  COLS,
                  on && "bg-info/5",
                  index < group.bindings.length - 1 && "shadow-[inset_0_-1px_0_var(--color-hair)]",
                )}
              >
                <span role="cell">
                  <Checkbox
                    checked={on}
                    disabled={group.recurring || group.lifecycle === "archived"}
                    onCheckedChange={() => onToggle(binding.marketRef)}
                    aria-label={`Select ${binding.marketRef}`}
                  />
                </span>
                <span role="cell" className="flex min-w-0 flex-col">
                  <span className="text-label truncate font-medium">{binding.label}</span>
                  <span className="text-caption text-muted-foreground truncate">
                    {marketKindOf(binding.marketRef)}
                  </span>
                </span>
                <span
                  role="cell"
                  title={binding.marketRef}
                  className="text-label text-muted-foreground truncate font-mono"
                >
                  {binding.marketRef}
                </span>
                <span role="cell" className="text-label truncate">
                  {sourceOf(binding, group.recurring)}
                </span>
                <span role="cell" className="text-label">
                  {binding.boundAt === null ? "—" : fullDate(binding.boundAt)}
                </span>
                <span
                  role="cell"
                  className={cn(
                    "text-label",
                    binding.tradable === true ? "text-foreground" : "text-muted-foreground",
                  )}
                >
                  {tradeOf(binding, group.recurring)}
                </span>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
