/**
 * 群详情 Overview 页签（照 `web-ops-group` 稿，SIGLA-2345；ADR-0280 §5、ADR-0282 §4、ADR-0279 §4）：
 * 生命周期块（virtual / active / archived / deleted，自建群另有取缔、解散）+ 计数 + 三轴与群键 / ID + 绑定市场。
 */
import { cn, StatTile, StatTileGroup } from "@sigla/uikit";

import { capitalize, LABEL_NAME } from "../../platform/opsGroupAudit";
import { actorNameOf, handleOf } from "../../platform/opsLabels";
import { fullDate, shortDate } from "../../platform/opsTime";
import { takenDownOf, type GroupModel } from "./groupModel";
import { originLabelOf, visibilityLabelOf } from "./peopleView";

type Tint = "ok" | "bad" | "muted";

const PILL: Record<Tint, string> = {
  ok: "bg-success/14 text-success",
  bad: "bg-destructive/14 text-destructive",
  muted: "bg-fill-2 text-muted-foreground",
};

function lifecycleBlock(model: GroupModel): {
  pill: string;
  tint: Tint;
  title: string;
  body: string;
} {
  if (takenDownOf(model) && model.takedown !== null) {
    const by =
      model.takedown.by === null ? "" : ` by ${actorNameOf(model.names, model.takedown.by)}`;
    return {
      pill: "Taken down",
      tint: "bad",
      title: `Taken down ${shortDate(model.takedown.at)}${by}`,
      body: `Read-only for everyone and hidden from discovery and search. The group page says “Taken down by Sigla”. Members can read until ${shortDate(model.takedown.deletesAt)}, then it’s deleted.`,
    };
  }
  if (model.lifecycle === "virtual")
    return {
      pill: "Virtual",
      tint: "muted",
      title: "Not created yet",
      body: "Tradable, but nobody has joined. Any action here creates it from the template.",
    };
  if (model.lifecycle === "deleted")
    return {
      pill: "Deleted",
      tint: "muted",
      title: `Deleted ${model.deletedAt === null ? "" : fullDate(model.deletedAt)}`,
      body: "Messages, members, media and bindings are gone. Only who it was and its audit remain, read-only for 1 year.",
    };
  const deletes = model.deletesAt === null ? "" : ` Deleted ${fullDate(model.deletesAt)}.`;
  if (model.lifecycle === "archived") {
    const at = model.archivedAt === null ? "" : shortDate(model.archivedAt);
    if (model.redirectName !== null)
      return {
        pill: "Archived",
        tint: "muted",
        title: `Archived ${at} · merged into ${model.redirectName}`,
        body: `Read-only. Its markets now open ${model.redirectName}.${deletes}`,
      };
    if (model.kind === "user" || model.kind === "official")
      return {
        pill: "Archived",
        tint: "muted",
        title: `Dissolved by the owner ${at}`,
        body: `Read-only and hidden from discovery.${deletes}`,
      };
    return model.origin === "outcome"
      ? {
          pill: "Archived",
          tint: "muted",
          title: `Archived ${at}`,
          body: `The 7 days after settlement are over. Bindings are closed.${deletes}`,
        }
      : {
          pill: "Archived",
          tint: "muted",
          title: `Archived ${at} · no tradable market for 7 days`,
          body: `Read-only and hidden from discovery. Comes back if a bound market trades again.${deletes}`,
        };
  }
  if (model.kind === "auto")
    return {
      pill: "Active",
      tint: "ok",
      title: `Active since ${model.createdAt === null ? "—" : shortDate(model.createdAt)}`,
      body:
        model.untradableSince === null
          ? "All bound markets are tradable."
          : `No bound market has traded since ${shortDate(model.untradableSince)}. It’s archived after 7 days.`,
    };
  return {
    pill: "Active",
    tint: "ok",
    title: "Active",
    body: model.kind === "user" ? "Owned and run by its own staff." : "Run by operators.",
  };
}

function deletedNote(model: GroupModel): string {
  if (model.deletedAt === null) return "—";
  const at = fullDate(model.deletedAt);
  if (model.deletedReason === "taken_down") return `${at} · 30 days after it was taken down`;
  if (model.deletedReason === "dissolved") return `${at} · 30 days after the owner dissolved it`;
  return `${at} · 1 year after it was archived`;
}

function ownerOf(model: GroupModel): string {
  if (model.kind !== "user") return "Sigla (system)";
  return model.ownerId === null ? "—" : handleOf(model.names, model.ownerId);
}

export function GroupOverview({ model }: { readonly model: GroupModel }) {
  const block = lifecycleBlock(model);
  const virtual = model.lifecycle === "virtual";
  const deleted = model.lifecycle === "deleted";
  const facts: { label: string; value: string; mono?: boolean }[] = [
    {
      label: "Origin",
      value: originLabelOf(model.origin, model.kind === "official"),
    },
    { label: "Visibility", value: visibilityLabelOf(model.visibility) },
    {
      label: "Labels",
      value:
        model.labels.length === 0
          ? "None"
          : model.labels.map((label) => LABEL_NAME[label]).join(", "),
    },
  ];
  if (model.groupKey !== null)
    facts.push({ label: "Group key", value: model.groupKey, mono: true });
  facts.push(
    model.groupId === null
      ? { label: "Group ID", value: "Assigned when created" }
      : { label: "Group ID", value: model.groupId, mono: true },
  );
  facts.push({ label: "Owner", value: ownerOf(model) });
  if (model.templateKind !== null && !deleted)
    facts.push({
      label: "Template",
      value: `${capitalize(model.templateKind)} template v${String(model.templateVersion ?? 1)}${virtual ? "" : ` · ${String(model.overriddenFields)} fields overridden`}`,
    });
  facts.push({
    label: "Created",
    value: model.createdAt === null ? "—" : fullDate(model.createdAt),
  });
  if (deleted) facts.push({ label: "Deleted", value: deletedNote(model) });
  if (!virtual && !deleted)
    facts.push({
      label: "Channels",
      value:
        model.channels.length === 0
          ? "0"
          : `${String(model.channels.length)} · ${model.channels.map((name) => `#${name}`).join(", ")}`,
    });
  const quiet = virtual || deleted;

  return (
    <>
      <div
        role="status"
        className={cn(
          "rounded-container flex gap-2.5 p-3",
          block.tint === "bad"
            ? "bg-destructive/6 shadow-[inset_0_0_0_1px_color-mix(in_oklch,var(--color-destructive)_24%,transparent)]"
            : "shadow-[inset_0_0_0_1px_var(--color-hair)]",
        )}
      >
        <span
          className={cn(
            "text-caption h-fit shrink-0 rounded-full px-2 py-px font-medium whitespace-nowrap",
            PILL[block.tint],
          )}
        >
          {block.pill}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-label font-semibold">{block.title}</span>
          <span className="text-caption text-muted-foreground">{block.body}</span>
        </span>
      </div>

      {!deleted && (
        <StatTileGroup aria-label="Activity">
          <StatTile
            label="Members"
            value={quiet ? "0" : model.memberCount.toLocaleString("en-US")}
          />
          <StatTile
            label="Messages, 24h"
            value={quiet ? "0" : model.messages24h.toLocaleString("en-US")}
          />
          <StatTile
            label="Bound markets"
            value={model.bindings === null ? "—" : String(model.bindings.length)}
          />
        </StatTileGroup>
      )}

      <section aria-labelledby="ops-group-axes" className="flex flex-col gap-2.5">
        <h2 id="ops-group-axes" className="text-title m-0 font-semibold">
          Group
        </h2>
        <dl className="rounded-container p-panel-p m-0 grid grid-cols-[160px_minmax(0,1fr)] gap-x-4 gap-y-2.5 shadow-[inset_0_0_0_1px_var(--color-hair)]">
          {facts.map((fact) => (
            <div key={fact.label} className="contents">
              <dt className="text-label text-muted-foreground">{fact.label}</dt>
              <dd
                className={cn(
                  "text-label m-0 min-w-0 [overflow-wrap:anywhere]",
                  fact.mono && "font-mono",
                )}
              >
                {fact.value}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {model.bindings !== null && !deleted && (
        <section aria-labelledby="ops-group-bindings" className="flex flex-col gap-2.5">
          <div className="flex items-baseline gap-2">
            <h2 id="ops-group-bindings" className="text-title m-0 font-semibold">
              Bound markets
            </h2>
            <span className="text-label text-muted-foreground">
              {virtual
                ? "Saved when the group is created"
                : `${String(model.bindings.length)} markets`}
            </span>
          </div>
          <div
            role="table"
            aria-label="Bound markets"
            className="rounded-container flex shrink-0 flex-col overflow-hidden shadow-[inset_0_0_0_1px_var(--color-hair)]"
          >
            <div
              role="row"
              className="text-caption text-muted-foreground px-panel-p grid min-h-(--row-dense) grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_112px_96px_112px] items-center gap-x-4 shadow-[inset_0_-1px_0_var(--color-hair)]"
            >
              <span role="columnheader">Market</span>
              <span role="columnheader">Market ref</span>
              <span role="columnheader">Bound by</span>
              <span role="columnheader">Since</span>
              <span role="columnheader">Trading</span>
            </div>
            {model.bindings.length === 0 ? (
              <div role="row" className="text-label text-muted-foreground px-panel-p py-3">
                <span role="cell">No open bindings.</span>
              </div>
            ) : (
              model.bindings.map((binding) => (
                <div
                  key={binding.marketRef}
                  role="row"
                  className="px-panel-p grid min-h-(--row) grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_112px_96px_112px] items-center gap-x-4 py-1.5 shadow-[inset_0_-1px_0_var(--color-hair)] last:shadow-none"
                >
                  <span role="cell" className="text-body truncate font-medium">
                    {binding.label}
                  </span>
                  <span
                    role="cell"
                    title={binding.marketRef}
                    className="text-label text-muted-foreground truncate font-mono"
                  >
                    {binding.marketRef}
                  </span>
                  <span role="cell" className="text-label">
                    {binding.source === "auto" ? "Auto" : "Operator"}
                  </span>
                  <span role="cell" className="text-label text-muted-foreground">
                    {binding.boundAt === null ? "Not saved" : shortDate(binding.boundAt)}
                  </span>
                  <span
                    role="cell"
                    className={cn(
                      "text-label",
                      binding.tradable === true ? "text-success" : "text-muted-foreground",
                    )}
                  >
                    {binding.tradable === null
                      ? "Unknown"
                      : binding.tradable
                        ? "Tradable"
                        : "Not tradable"}
                  </span>
                </div>
              ))
            )}
          </div>
          <span className="text-caption text-muted-foreground">
            Rebind, merge and split are on Bindings. Bindings never change on their own after the
            group is created.
          </span>
        </section>
      )}
    </>
  );
}
