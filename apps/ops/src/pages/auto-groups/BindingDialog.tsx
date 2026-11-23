/**
 * 绑定写动作的确认弹窗（照 `web-ops-bindings` 稿，SIGLA-2346）：目标群键 + 现算预览（哪些市场从哪到哪、
 * 每个受影响的群会怎样）+ 必填备注。预览只是体验，拒绝以服务端判据为准（跨来源 / 已归档 / 群键已被占用）。
 */
import { useState } from "react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";

import { opsErrorCode, type OpsBindingGroupWire } from "../../platform/opsApi";
import { useBindingMutations, useBindingTarget } from "../../platform/useAutoGroupConfig";
import { useRequiredNote } from "../../platform/useRequiredNote";
import { OpsNoteField } from "../../shell/OpsNoteField";

export type BindingAction = "move" | "split" | "merge";

const PILL = {
  archives: ["Archives", "bg-warning/14 text-warning"],
  gains: ["Gains", "bg-success/14 text-success"],
  keeps: ["Keeps", "bg-fill-2 text-muted-foreground"],
  new: ["New", "bg-info/14 text-info"],
} as const;

interface Effect {
  readonly pill: keyof typeof PILL;
  readonly group: string;
  readonly key: string;
  readonly body: string;
}

const ERROR_TEXT: Record<string, string> = {
  CROSS_ORIGIN:
    "Outcome groups can’t take asset markets, and asset groups can’t take outcome markets.",
  TARGET_ARCHIVED: "That group is archived. Pick an active or virtual group.",
  KEY_TAKEN: "That key already has a group. Use Move to group instead.",
  TARGET_NOT_FOUND: "No group or tradable market uses that key.",
  SAME_GROUP_KEY: "That’s the group these markets are already in.",
  SERIES_LOCKED: "Single periods of a recurring series can’t be moved. Merge the series instead.",
  INVALID_GROUP_KEY: "Enter a group key like asset:BTC or outcome:question:4120.",
  BINDING_CONFLICT: "Someone changed these bindings just now. Search again and retry.",
  BINDING_NOT_FOUND: "One of these markets is no longer in this group. Search again and retry.",
};

const plural = (count: number, word: string) => `${String(count)} ${word}${count === 1 ? "" : "s"}`;

function originOf(groupKey: string): "asset" | "outcome" | null {
  if (groupKey.startsWith("asset:")) return "asset";
  if (groupKey.startsWith("outcome:")) return "outcome";
  return null;
}

export function BindingDialog({
  action,
  source,
  refs,
  onCancel,
  onDone,
}: {
  readonly action: BindingAction;
  readonly source: OpsBindingGroupWire;
  readonly refs: readonly string[];
  readonly onCancel: () => void;
  readonly onDone: (message: string) => void;
}) {
  const [target, setTarget] = useState("");
  const note = useRequiredNote();
  const key = target.trim();
  const lookup = useBindingTarget(key);
  const mutations = useBindingMutations();
  const pending = mutations.move.isPending || mutations.merge.isPending;
  const serverError = mutations.move.error ?? mutations.merge.error;

  const found =
    lookup.data?.groups.find((group) => group.groupKey === key && group.lifecycle !== "archived") ??
    lookup.data?.groups.find((group) => group.groupKey === key) ??
    null;
  const targetState = found === null ? "none" : found.lifecycle;
  const markets =
    action === "merge"
      ? source.bindings
      : source.bindings.filter((binding) => refs.includes(binding.marketRef));
  const emptiesSource = action === "merge" || markets.length === source.bindings.length;
  const sourceLanded = source.groupId !== null && source.lifecycle === "active";

  // 现算的拒绝（与服务端 groupBindingDenialOf 同一套口径）。
  const denial =
    key === ""
      ? null
      : originOf(key) === null
        ? "INVALID_GROUP_KEY"
        : key === source.groupKey
          ? "SAME_GROUP_KEY"
          : originOf(key) !== source.origin
            ? "CROSS_ORIGIN"
            : lookup.isPending
              ? null
              : action === "split"
                ? targetState === "active" || targetState === "virtual"
                  ? "KEY_TAKEN"
                  : null
                : targetState === "archived"
                  ? "TARGET_ARCHIVED"
                  : targetState === "none"
                    ? "TARGET_NOT_FOUND"
                    : null;
  const ready = key !== "" && denial === null && !lookup.isPending;
  const targetName = action === "split" ? `${key} · new` : (found?.name ?? key);

  const resolved =
    !ready || found === null
      ? action === "split" && ready
        ? "New group · stays virtual until someone joins"
        : null
      : [
          found.name,
          found.lifecycle === "virtual" ? "Virtual" : "Active",
          ...(found.official ? ["Official"] : []),
          found.lifecycle === "virtual" ? "not created yet" : plural(found.memberCount, "member"),
        ].join(" · ");

  const effects: Effect[] = [];
  if (ready) {
    if (emptiesSource && sourceLanded)
      effects.push({
        pill: "archives",
        group: source.name,
        key: source.groupKey,
        body: `${action === "merge" ? "Becomes read-only and leaves discovery." : "Has no markets left, so this is the same as a merge: it’s archived."} Its header says “Moved to ${targetName}” and links there. ${plural(source.memberCount, "member")} stay here and aren’t added there. History stays here. Deleted after 1 year.`,
      });
    else if (emptiesSource)
      effects.push({
        pill: "keeps",
        group: source.name,
        key: source.groupKey,
        body: "No markets left. The group stays virtual until someone joins, and with no market nobody can join it, so it never gets created.",
      });
    else
      effects.push({
        pill: "keeps",
        group: source.name,
        key: source.groupKey,
        body: `Keeps ${plural(source.bindings.length - markets.length, "market")}. Members and history stay.`,
      });
    if (action === "split")
      effects.push({
        pill: "new",
        group: key,
        key,
        body: `The group stays virtual until someone joins, then it’s created from the ${source.origin} template. Not labeled Official: it isn’t an anchor. Add the label in Groups if Sigla vouches for it.`,
      });
    else
      effects.push({
        pill: "gains",
        group: targetName,
        key,
        body:
          targetState === "virtual" && !(emptiesSource && sourceLanded)
            ? `Gains ${plural(markets.length, "market")}, saved as an operator binding. It stays virtual until someone joins.`
            : `Gains ${plural(markets.length, "market")}${source.recurring ? " and every new period" : ""}. Its channels, rules and overrides don’t change.`,
      });
  }

  const copy = {
    merge: {
      title: `Merge ${source.name} into…`,
      body: `Every market of ${source.name} moves to the target. ${source.name} is archived and links there.`,
      targetLabel: "Target group key",
      confirm: "Merge groups",
    },
    move: {
      title: `Move ${plural(refs.length, "market")} to another group`,
      body:
        source.lifecycle === "virtual"
          ? `${source.name} was never created, so only the binding changes. Nobody is moved and nothing is archived.`
          : "The market opens the target group from now on: trade page entry, group page markets and position badges.",
      targetLabel: "Target group key",
      confirm: refs.length === 1 ? "Move market" : "Move markets",
    },
    split: {
      title: `Split ${plural(refs.length, "market")} into a new group`,
      body: "Give the markets their own group key. The new group starts from the template.",
      targetLabel: "New group key",
      confirm: "Split",
    },
  }[action];

  const confirm = () => {
    const reason = note.take();
    if (reason === null || !ready) return;
    if (action === "merge")
      mutations.merge.mutate(
        {
          fromGroupKey: source.groupKey,
          targetGroupKey: key,
          note: reason,
        },
        {
          onSuccess: () => onDone(`Groups merged. ${source.name} is archived.`),
        },
      );
    else
      mutations.move.mutate(
        {
          action,
          fromGroupKey: source.groupKey,
          marketRefs: [...refs],
          targetGroupKey: key,
          note: reason,
        },
        {
          onSuccess: () =>
            onDone(
              action === "split"
                ? `Split. ${key} is ready as a virtual group.`
                : `${refs.length === 1 ? "Market" : "Markets"} moved to ${targetName}.`,
            ),
        },
      );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent role="alertdialog" size="lg">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription className="text-body-lg">{copy.body}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <Field data-invalid={denial !== null}>
            <FieldLabel htmlFor="ops-bind-target">{copy.targetLabel}</FieldLabel>
            <Input
              id="ops-bind-target"
              variant="inside"
              className="font-mono"
              value={target}
              aria-invalid={denial !== null || undefined}
              destructive={denial !== null}
              placeholder={action === "split" ? "e.g. asset:hip3:cash:TSLA" : "e.g. asset:BTC"}
              onChange={(event) => setTarget(event.target.value)}
            />
            {denial !== null && <FieldError>{ERROR_TEXT[denial] ?? denial}</FieldError>}
            {resolved !== null && <FieldDescription>{resolved}</FieldDescription>}
          </Field>
          {ready && (
            <div className="flex flex-col gap-2">
              <span className="text-label font-medium">Preview</span>
              <div
                role="table"
                aria-label="Markets that move"
                className="rounded-container overflow-hidden shadow-[inset_0_0_0_1px_var(--color-hair)]"
              >
                <div
                  role="row"
                  className="text-caption text-muted-foreground bg-fill-3 grid min-h-8 grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_16px_minmax(0,1fr)] items-center gap-x-3 px-3"
                >
                  <span role="columnheader">
                    {plural(markets.length, "market")}
                    {action === "merge" && source.recurring ? " and future periods" : ""}
                  </span>
                  <span role="columnheader">From</span>
                  <span role="columnheader" />
                  <span role="columnheader">To</span>
                </div>
                {markets.map((market) => (
                  <div
                    key={market.marketRef}
                    role="row"
                    className="text-label grid min-h-10 grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_16px_minmax(0,1fr)] items-center gap-x-3 px-3 py-1 shadow-[inset_0_1px_0_var(--color-hair)]"
                  >
                    <span role="cell" className="flex min-w-0 flex-col">
                      <span className="truncate">{market.label}</span>
                      <span className="text-caption text-muted-foreground truncate font-mono">
                        {market.marketRef}
                      </span>
                    </span>
                    <span role="cell" className="truncate">
                      {source.name}
                      {source.lifecycle === "virtual" ? " · virtual" : ""}
                    </span>
                    <span role="cell" aria-hidden="true" className="text-muted-foreground">
                      →
                    </span>
                    <span role="cell" className="truncate">
                      {targetName}
                    </span>
                  </div>
                ))}
              </div>
              <div className="flex flex-col gap-2">
                {effects.map((effect) => (
                  <div key={effect.pill + effect.key} className="flex gap-2.5">
                    <span
                      className={cn(
                        "text-caption h-fit shrink-0 rounded-full px-2 py-px font-medium",
                        PILL[effect.pill][1],
                      )}
                    >
                      {PILL[effect.pill][0]}
                    </span>
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-label font-medium">
                        {effect.group}{" "}
                        <span className="text-caption text-muted-foreground font-mono font-normal">
                          {effect.key}
                        </span>
                      </span>
                      <span className="text-caption text-muted-foreground">{effect.body}</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
          <OpsNoteField
            id="ops-bind-note"
            note={note}
            placeholder="Why? This goes into the ops audit."
            error={
              serverError === null
                ? null
                : (ERROR_TEXT[opsErrorCode(serverError)] ?? opsErrorCode(serverError))
            }
          />
          <span className="text-caption text-muted-foreground">
            Takes effect right away for everyone. Logged to the ops audit with your note. To undo,
            move the markets back; an archived group comes back when it gets a market again.
          </span>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" size="small" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="small"
            disabled={!ready}
            loading={pending}
            onClick={confirm}
          >
            {copy.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
