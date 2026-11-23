/**
 * 模板（照 `web-ops-templates` 稿，SIGLA-2346；ADR-0280 §6、ADR-0282 §2、ADR-0283 §7）：
 * asset / outcome 两份模板、只追加版本。编辑 → Review N changes（逐项 vN → vN+1 + 生效范围 + 受影响群数 + 必填原因）
 * → 发布新版本；右栏版本历史 = 变更审计，点开某版看当时的改动，可 Restore as vN+1（回滚也是发新版本）。
 * 每个字段标 Applies to 与 Overridden in（覆盖了该项的群数，点开看是哪些群）。
 */
import { useState } from "react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { FieldError } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { toast } from "@sigla/uikit/ui/sonner";
import { Textarea } from "@sigla/uikit/ui/textarea";

import {
  opsErrorCode,
  type AutoGroupTemplateKindWire,
  type OpsAutoGroupTemplateWire,
  type OpsConfigVersionWire,
  type OpsMeWire,
} from "../../platform/opsApi";
import { stampUtc } from "../../platform/opsTime";
import {
  APPLIES_LABEL,
  APPLIES_PILL,
  applySlice,
  changedFields,
  TEMPLATE_SECTIONS,
  templateSliceOf,
  type TemplateFieldDef,
} from "../../platform/templateFields";
import {
  useAutoGroupConfig,
  useAutoGroupConfigMutations,
  useTemplateVersions,
} from "../../platform/useAutoGroupConfig";
import { OpsEmpty } from "../../shell/OpsEmpty";
import { OpsIcon } from "../../shell/OpsIcon";
import { OpsPageFrame } from "../../shell/OpsPageFrame";
import { OpsTab, OpsTabs } from "../../shell/OpsTabs";
import { OverriddenInDialog, PublishDialog, VersionDialog } from "./TemplateDialogs";
import { VersionHistory, type VersionHistoryItem } from "./VersionHistory";

const KINDS: readonly {
  readonly kind: AutoGroupTemplateKindWire;
  readonly label: string;
}[] = [
  { kind: "asset", label: "Asset" },
  { kind: "outcome", label: "Outcome" },
];

const COLS = "grid-cols-[minmax(0,1.1fr)_minmax(0,1.4fr)_128px_104px]";

type TemplateBody = Omit<OpsAutoGroupTemplateWire, "kind" | "version">;

function bodyOf(template: OpsAutoGroupTemplateWire): TemplateBody {
  const { kind: _kind, version: _version, ...body } = template;
  return body;
}

/** 编辑草稿：字段 ID → 编辑框文字（只记改过的字段）。 */
type Draft = Record<string, string>;

/** 草稿 → 模板正文；任一字段不合法给出各字段的错误。 */
function resolveDraft(
  base: TemplateBody,
  draft: Draft,
): { body: TemplateBody; errors: Record<string, string> } {
  let body = base;
  const errors: Record<string, string> = {};
  for (const section of TEMPLATE_SECTIONS)
    for (const field of section.fields) {
      const text = draft[field.id];
      if (text === undefined) continue;
      const parsed = field.parse(text);
      if ("error" in parsed) errors[field.id] = parsed.error;
      else body = applySlice(body, parsed.slice);
    }
  return { body, errors };
}

function draftFrom(base: TemplateBody, target: TemplateBody): Draft {
  const draft: Draft = {};
  for (const field of changedFields(base, target))
    draft[field.id] = field.editText(templateSliceOf(field, target));
  return draft;
}

export function TemplatesPage({ self }: { readonly self: OpsMeWire }) {
  const [kind, setKind] = useState<AutoGroupTemplateKindWire>("asset");
  const config = useAutoGroupConfig();
  const versions = useTemplateVersions(kind);
  const live = config.data?.templates.find((template) => template.kind === kind) ?? null;

  return (
    <OpsPageFrame operator={self} title="Templates">
      {config.isPending ? (
        <div className="px-page-x flex flex-col gap-2 py-4">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} className="h-10 w-full" />
          ))}
        </div>
      ) : config.isError || live === null || config.data === undefined ? (
        <OpsEmpty
          icon={<OpsIcon name="info" size={20} />}
          title="Couldn’t load templates"
          body={config.isError ? opsErrorCode(config.error) : "No template found."}
        />
      ) : (
        <TemplateEditor
          key={`${kind}:${String(live.version)}`}
          kind={kind}
          onKind={setKind}
          live={live}
          liveVersions={Object.fromEntries(
            config.data.templates.map((template) => [template.kind, template.version]),
          )}
          usage={config.data.usage[kind]}
          overrideCounts={config.data.overrideCounts[kind]}
          versions={versions.data ?? null}
        />
      )}
    </OpsPageFrame>
  );
}

function TemplateEditor({
  kind,
  onKind,
  live,
  liveVersions,
  usage,
  overrideCounts,
  versions,
}: {
  readonly kind: AutoGroupTemplateKindWire;
  readonly onKind: (kind: AutoGroupTemplateKindWire) => void;
  readonly live: OpsAutoGroupTemplateWire;
  readonly liveVersions: Record<string, number>;
  readonly usage: number;
  readonly overrideCounts: Record<string, number>;
  readonly versions: NonNullable<ReturnType<typeof useTemplateVersions>["data"]> | null;
}) {
  const mutations = useAutoGroupConfigMutations();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [restoredFrom, setRestoredFrom] = useState<number | null>(null);
  const [dialog, setDialog] = useState<
    | { readonly kind: "publish" }
    | { readonly kind: "version"; readonly version: number }
    | { readonly kind: "overridden"; readonly field: TemplateFieldDef }
    | null
  >(null);
  const base = bodyOf(live);
  const editing = draft !== null;
  const resolved = resolveDraft(base, draft ?? {});
  const changed = changedFields(base, resolved.body);
  const hasErrors = Object.keys(resolved.errors).length > 0;
  const liveLabel = `v${String(live.version)}`;
  const nextLabel = `v${String(live.version + 1)}`;

  const historyItems: VersionHistoryItem[] = (versions?.versions ?? []).map((row, index, all) => {
    const previous = all[index + 1];
    const fields =
      previous === undefined
        ? "All fields"
        : changedFields(previous.template, row.template)
            .map((field) => field.label)
            .join(", ") || "No field changes";
    return {
      key: row.version,
      version: `v${String(row.version)}`,
      live: row.version === live.version,
      at: stampUtc(row.createdAt),
      by: authorOf(row, versions?.names.operators ?? {}),
      change: `Changed: ${fields}`,
      reason: row.reason,
      onOpen: () => setDialog({ kind: "version", version: row.version }),
    };
  });

  const publish = (reason: string) => {
    mutations.saveTemplate.mutate(
      { kind, template: resolved.body, reason, restoredFrom },
      {
        onSuccess: (result) => {
          setDialog(null);
          setDraft(null);
          setRestoredFrom(null);
          toast.success(
            `${kind === "asset" ? "Asset" : "Outcome"} template v${String(result.template.version)} is live.`,
          );
        },
      },
    );
  };

  return (
    <>
      <div className="px-page-x flex shrink-0 items-center gap-3 pt-1 pb-3">
        <OpsTabs
          label="Template"
          value={kind}
          onValueChange={(next) => {
            if (next !== kind) onKind(next);
          }}
        >
          {KINDS.map((entry) => (
            <OpsTab key={entry.kind} value={entry.kind}>
              {entry.label}
              <span className="text-caption text-muted-foreground font-mono">
                v{String(liveVersions[entry.kind] ?? 1)}
              </span>
            </OpsTab>
          ))}
        </OpsTabs>
        <span className="text-label text-muted-foreground min-w-0 flex-1 truncate">
          Used by {usage.toLocaleString("en-US")} {kind} group
          {usage === 1 ? "" : "s"} · live {liveLabel}
        </span>
        {editing ? (
          <>
            <Button
              type="button"
              variant="outline"
              size="small"
              onClick={() => {
                setDraft(null);
                setRestoredFrom(null);
              }}
            >
              Discard
            </Button>
            <Button
              type="button"
              variant="primary"
              size="small"
              disabled={changed.length === 0 || hasErrors}
              onClick={() => setDialog({ kind: "publish" })}
            >
              Review {changed.length} change{changed.length === 1 ? "" : "s"}
            </Button>
          </>
        ) : (
          <Button type="button" variant="primary" size="small" onClick={() => setDraft({})}>
            Edit template
          </Button>
        )}
      </div>
      <div className="border-hair flex min-h-0 flex-1 border-t">
        <div data-thin-scroll className="px-page-x min-w-0 flex-1 overflow-y-auto pt-4 pb-8">
          <div className="text-caption text-muted-foreground mb-3 flex flex-wrap gap-x-6 gap-y-1">
            <span className="flex items-center gap-2">
              <span className={cn("rounded-full px-2 py-px font-medium", APPLIES_PILL.all_groups)}>
                All groups now
              </span>
              Existing groups follow the new version right away, unless they override the field.
            </span>
            <span className="flex items-center gap-2">
              <span className={cn("rounded-full px-2 py-px font-medium", APPLIES_PILL.new_groups)}>
                New groups only
              </span>
              Used once, when a group is created. Existing groups keep what they have.
            </span>
          </div>
          <div role="table" aria-label="Template fields">
            <div
              role="row"
              className={cn(
                "text-caption text-muted-foreground grid min-h-(--row-dense) items-center gap-x-4 shadow-[inset_0_-1px_0_var(--color-hair)]",
                COLS,
              )}
            >
              <span role="columnheader">Field</span>
              <span role="columnheader">
                {editing ? `Draft · was ${liveLabel}` : `Value · ${liveLabel}`}
              </span>
              <span role="columnheader">Applies to</span>
              <span role="columnheader">Overridden in</span>
            </div>
            {TEMPLATE_SECTIONS.map((section) => (
              <div key={section.label} role="rowgroup">
                <div role="row" className="pt-4 pb-1">
                  <span role="cell" className="text-caption text-muted-foreground font-medium">
                    {section.label}
                  </span>
                </div>
                {section.fields.map((field) => {
                  const liveSlice = templateSliceOf(field, base);
                  const draftText = draft?.[field.id];
                  const fieldChanged = changed.includes(field);
                  const count = overrideCounts[field.id] ?? 0;
                  const error = resolved.errors[field.id];
                  return (
                    <div
                      key={field.id}
                      role="row"
                      className={cn(
                        "grid min-h-11 items-center gap-x-4 py-1.5 shadow-[inset_0_-1px_0_var(--color-hair)]",
                        COLS,
                        fieldChanged && "bg-info/5",
                      )}
                    >
                      <span role="cell" className="text-label flex min-w-0 items-center gap-2">
                        {fieldChanged && (
                          <span
                            aria-label="Changed"
                            className="bg-info size-1.5 shrink-0 rounded-full"
                          />
                        )}
                        <span className="truncate">{field.label}</span>
                      </span>
                      <span role="cell" className="flex min-w-0 flex-col gap-1 py-0.5">
                        {!editing ? (
                          <span className="text-label truncate" title={field.format(liveSlice)}>
                            {field.format(liveSlice)}
                          </span>
                        ) : field.multiline === true ? (
                          <Textarea
                            aria-label={field.label}
                            rows={5}
                            value={draftText ?? field.editText(liveSlice)}
                            onChange={(event) =>
                              setDraft({
                                ...draft,
                                [field.id]: event.target.value,
                              })
                            }
                          />
                        ) : (
                          <span className="flex items-center gap-2">
                            <span className="w-40 shrink-0">
                              <Input
                                variant="inside"
                                size="sm"
                                aria-label={field.label}
                                aria-invalid={error !== undefined || undefined}
                                destructive={error !== undefined}
                                value={draftText ?? field.editText(liveSlice)}
                                onChange={(event) =>
                                  setDraft({
                                    ...draft,
                                    [field.id]: event.target.value,
                                  })
                                }
                              />
                            </span>
                            <span className="text-caption text-muted-foreground truncate">
                              {field.hint}
                            </span>
                          </span>
                        )}
                        {error !== undefined && <FieldError>{error}</FieldError>}
                        {editing && fieldChanged && (
                          <span className="text-caption text-muted-foreground truncate">
                            {liveLabel}:{" "}
                            {field.multiline === true
                              ? "see the diff when you review"
                              : field.format(liveSlice)}
                          </span>
                        )}
                      </span>
                      <span role="cell">
                        <span
                          className={cn(
                            "text-caption rounded-full px-2 py-px font-medium whitespace-nowrap",
                            APPLIES_PILL[field.appliesTo],
                          )}
                        >
                          {APPLIES_LABEL[field.appliesTo]}
                        </span>
                      </span>
                      <span role="cell" className="text-label">
                        {count > 0 ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="small"
                            aria-label={`${String(count)} groups override ${field.label}`}
                            onClick={() => setDialog({ kind: "overridden", field })}
                          >
                            {count} group{count === 1 ? "" : "s"}
                          </Button>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <p className="text-caption text-muted-foreground pt-4">
            Group name, icon, description and markets come from the group key and HL metadata, so
            they aren’t template fields. Announcement channels aren’t in the template; add one per
            group.
          </p>
        </div>
        <VersionHistory
          items={versions === null ? null : historyItems}
          foot="Versions are never edited. Restoring an old one publishes it as a new version."
        />
      </div>

      {dialog?.kind === "publish" && (
        <PublishDialog
          kind={kind}
          liveLabel={liveLabel}
          nextLabel={nextLabel}
          base={base}
          next={resolved.body}
          changed={changed}
          usage={usage}
          overrideCounts={overrideCounts}
          pending={mutations.saveTemplate.isPending}
          error={mutations.saveTemplate.isError ? opsErrorCode(mutations.saveTemplate.error) : null}
          onCancel={() => setDialog(null)}
          onPublish={publish}
        />
      )}
      {dialog?.kind === "version" && versions !== null && (
        <VersionDialog
          kind={kind}
          versions={versions.versions}
          version={dialog.version}
          liveVersion={live.version}
          nextLabel={nextLabel}
          author={(row) => authorOf(row, versions.names.operators)}
          onClose={() => setDialog(null)}
          onRestore={(template) => {
            setDraft(draftFrom(base, bodyOf(template)));
            setRestoredFrom(template.version === live.version ? null : template.version);
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "overridden" && (
        <OverriddenInDialog kind={kind} field={dialog.field} onClose={() => setDialog(null)} />
      )}
    </>
  );
}

function authorOf(row: OpsConfigVersionWire, operators: Record<string, string>): string {
  if (row.createdBy === "system") return "Built in";
  return operators[row.createdBy] ?? row.createdBy;
}
