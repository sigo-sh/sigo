/**
 * 模板页的三个弹窗（照 `web-ops-templates` 稿，SIGLA-2346）：发布确认（逐项 vN → vN+1 + 生效范围 + 受影响群数 +
 * 必填原因）、版本详情（当时的改动 + Restore as vN+1）、Overridden in（覆盖了该字段的群）。
 */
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
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import {
  opsErrorCode,
  type AutoGroupTemplateKindWire,
  type OpsAutoGroupTemplateWire,
  type OpsConfigVersionWire,
} from "../../platform/opsApi";
import { opsPaths } from "../../platform/opsRouter";
import { stampUtc } from "../../platform/opsTime";
import {
  APPLIES_LABEL,
  APPLIES_PILL,
  changedFields,
  templateSliceOf,
  type AppliesTo,
  type FieldSlice,
  type TemplateFieldDef,
} from "../../platform/templateFields";
import { useOverriddenGroups } from "../../platform/useAutoGroupConfig";
import { useRequiredNote } from "../../platform/useRequiredNote";
import { OpsIcon } from "../../shell/OpsIcon";
import { OpsLink } from "../../shell/OpsLink";
import { OpsNoteField } from "../../shell/OpsNoteField";

type TemplateBody = Omit<OpsAutoGroupTemplateWire, "kind" | "version">;

function DiffTable({
  fromCol,
  toCol,
  rows,
}: {
  readonly fromCol: string;
  readonly toCol: string;
  readonly rows: readonly {
    readonly field: string;
    readonly from: string;
    readonly to: string;
    readonly applies: AppliesTo;
  }[];
}) {
  const cols = "grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.2fr)_120px]";
  return (
    <div
      role="table"
      aria-label="Changes"
      className="rounded-container overflow-hidden shadow-[inset_0_0_0_1px_var(--color-hair)]"
    >
      <div
        role="row"
        className={cn(
          "text-caption text-muted-foreground bg-fill-3 grid min-h-8 items-center gap-x-3 px-3",
          cols,
        )}
      >
        <span role="columnheader">Field</span>
        <span role="columnheader">{fromCol}</span>
        <span role="columnheader">{toCol}</span>
        <span role="columnheader">Applies to</span>
      </div>
      {rows.map((row) => (
        <div
          key={row.field}
          role="row"
          className={cn(
            "text-label grid min-h-10 items-center gap-x-3 px-3 py-1.5 shadow-[inset_0_1px_0_var(--color-hair)]",
            cols,
          )}
        >
          <span role="cell" className="font-medium">
            {row.field}
          </span>
          <span role="cell" className="text-muted-foreground break-words">
            {row.from}
          </span>
          <span role="cell" className="break-words">
            {row.to}
          </span>
          <span role="cell">
            <span
              className={cn(
                "text-caption rounded-full px-2 py-px font-medium whitespace-nowrap",
                APPLIES_PILL[row.applies],
              )}
            >
              {APPLIES_LABEL[row.applies]}
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}

/** 群规这类长文本的 diff：只显示第一处不同的行。 */
function diffText(field: TemplateFieldDef, from: FieldSlice, to: FieldSlice): [string, string] {
  if (field.multiline !== true) return [field.format(from), field.format(to)];
  const key = field.keys[0] ?? "";
  const textOf = (value: unknown) => (typeof value === "string" ? value : "");
  const a = textOf(from[key]).split("\n");
  const b = textOf(to[key]).split("\n");
  const index = Math.max(
    0,
    b.findIndex((line, position) => line !== a[position]),
  );
  return [`“${a[index] ?? ""}”`, `“${b[index] ?? ""}”`];
}

export function PublishDialog({
  kind,
  liveLabel,
  nextLabel,
  base,
  next,
  changed,
  usage,
  overrideCounts,
  pending,
  error,
  onCancel,
  onPublish,
}: {
  readonly kind: AutoGroupTemplateKindWire;
  readonly liveLabel: string;
  readonly nextLabel: string;
  readonly base: TemplateBody;
  readonly next: TemplateBody;
  readonly changed: readonly TemplateFieldDef[];
  readonly usage: number;
  readonly overrideCounts: Record<string, number>;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onCancel: () => void;
  readonly onPublish: (reason: string) => void;
}) {
  const reason = useRequiredNote();
  const rows = changed.map((field) => {
    const [from, to] = diffText(field, templateSliceOf(field, base), templateSliceOf(field, next));
    return { field: field.label, from, to, applies: field.appliesTo };
  });
  const impact = changed.flatMap((field) => {
    if (field.appliesTo === "new_groups") return [];
    const count = overrideCounts[field.id] ?? 0;
    const follow = Math.max(0, usage - count);
    return [
      count === 0
        ? `${field.label}: all ${follow.toLocaleString("en-US")} ${kind} groups switch now. No group overrides it.`
        : `${field.label}: ${follow.toLocaleString("en-US")} ${kind} groups switch now. ${String(count)} group${count === 1 ? " overrides" : "s override"} it and keep${count === 1 ? "s" : ""} their own value.`,
    ];
  });
  if (changed.some((field) => field.appliesTo === "new_groups"))
    impact.push(
      "Channel names and the default slow mode only apply to groups created from now on. Existing channels keep their names.",
    );
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent role="alertdialog" size="lg">
        <DialogHeader>
          <DialogTitle>
            Publish {kind} template {nextLabel}
          </DialogTitle>
          <DialogDescription className="text-body-lg">
            {liveLabel} stays in history. Groups that follow the template switch to {nextLabel} as
            soon as you publish.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <DiffTable fromCol={liveLabel} toCol={nextLabel} rows={rows} />
          {impact.map((line) => (
            <div key={line} className="text-caption text-muted-foreground flex gap-2">
              <OpsIcon name="info" size={14} strokeWidth={2} className="mt-px shrink-0" />
              <span>{line}</span>
            </div>
          ))}
          <OpsNoteField
            id="ops-tpl-note"
            label="Reason"
            note={reason}
            placeholder="Why? Shown in version history and the ops audit."
            missingText="Add a reason before you publish."
            error={error}
          />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" size="small" onClick={onCancel}>
            Keep editing
          </Button>
          <Button
            type="button"
            variant="primary"
            size="small"
            loading={pending}
            onClick={() => {
              const text = reason.take();
              if (text !== null) onPublish(text);
            }}
          >
            Publish {nextLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function VersionDialog({
  kind,
  versions,
  version,
  liveVersion,
  nextLabel,
  author,
  onClose,
  onRestore,
}: {
  readonly kind: AutoGroupTemplateKindWire;
  readonly versions: ReadonlyArray<OpsConfigVersionWire & { template: OpsAutoGroupTemplateWire }>;
  readonly version: number;
  readonly liveVersion: number;
  readonly nextLabel: string;
  readonly author: (row: OpsConfigVersionWire) => string;
  readonly onClose: () => void;
  readonly onRestore: (template: OpsAutoGroupTemplateWire) => void;
}) {
  const index = versions.findIndex((row) => row.version === version);
  const row = versions[index];
  if (row === undefined) return null;
  const previous = versions[index + 1];
  const label = `v${String(row.version)}`;
  const restorable = row.version !== liveVersion;
  const rows =
    previous === undefined
      ? [
          {
            field: "All fields",
            from: "—",
            to: "Built-in defaults",
            applies: "all_groups" as const,
          },
        ]
      : changedFields(previous.template, row.template).map((field) => {
          const [from, to] = diffText(
            field,
            templateSliceOf(field, previous.template),
            templateSliceOf(field, row.template),
          );
          return { field: field.label, from, to, applies: field.appliesTo };
        });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>
            {kind === "asset" ? "Asset" : "Outcome"} template {label}
          </DialogTitle>
          <DialogDescription className="text-body-lg">
            {author(row)} · {stampUtc(row.createdAt)}
            {row.reason === null ? "" : `. “${row.reason}”`}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <DiffTable fromCol="Before" toCol={label} rows={rows} />
          <span className="text-caption text-muted-foreground">
            {restorable
              ? `Restoring copies ${label} into an edit you review and publish as ${nextLabel}.`
              : "This is the live version."}
          </span>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" size="small" onClick={onClose}>
            Close
          </Button>
          <Button
            type="button"
            variant="outline"
            size="small"
            onClick={() => onRestore(row.template)}
          >
            {restorable ? `Restore as ${nextLabel}…` : "Edit template"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function OverriddenInDialog({
  kind,
  field,
  onClose,
}: {
  readonly kind: AutoGroupTemplateKindWire;
  readonly field: TemplateFieldDef;
  readonly onClose: () => void;
}) {
  const groups = useOverriddenGroups(kind, field.id);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Groups that override {field.label}</DialogTitle>
          <DialogDescription className="text-body-lg">
            They keep their own value when the template changes. Clear the override on the group’s
            Overrides tab.
          </DialogDescription>
        </DialogHeader>
        <div className="flex max-h-80 flex-col overflow-y-auto">
          {groups.data !== undefined ? (
            groups.data.groups.map((group) => (
              <OpsLink
                key={group.groupId}
                href={opsPaths.group(group.groupId)}
                className="text-label hover:bg-fill-3 rounded-control flex flex-col px-2 py-1.5"
              >
                <span className="font-medium">{group.name ?? group.groupId}</span>
                <span className="text-caption text-muted-foreground font-mono">
                  {group.groupId}
                </span>
              </OpsLink>
            ))
          ) : groups.isError ? (
            <span className="text-caption text-destructive">{opsErrorCode(groups.error)}</span>
          ) : (
            <Skeleton className="h-10 w-full" />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
