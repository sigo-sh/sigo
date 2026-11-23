/**
 * 群详情的 Overrides 页签（照 `web-ops-group` 稿，SIGLA-2346；ADR-0280 §6）：逐项对比模板值与本群值，
 * 覆盖项可清除；字段分区与命名和模板页逐字一致（共用 `templateFields`）。只有自动群有这一页；
 * 改一个字段 = 单群覆盖写一项（必填备注，写群治理审计与 ops_audit），频道名 / 默认频道慢速当场改到本群频道上。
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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@sigla/uikit/ui/select";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { toast } from "@sigla/uikit/ui/sonner";
import { Textarea } from "@sigla/uikit/ui/textarea";

import { opsErrorCode, type OpsAutoGroupTemplateWire } from "../../platform/opsApi";
import {
  overrideSliceOf,
  TEMPLATE_FIELDS,
  TEMPLATE_SECTIONS,
  templateFieldOf,
  templateSliceOf,
  type TemplateFieldDef,
} from "../../platform/templateFields";
import {
  useAutoGroupConfig,
  useGroupConfigDetail,
  useTemplateOverrideMutation,
} from "../../platform/useAutoGroupConfig";
import { useRequiredNote } from "../../platform/useRequiredNote";
import { OpsNoteField } from "../../shell/OpsNoteField";
import type { GroupModel } from "./groupModel";

const COLS = "grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)_72px]";

export function GroupOverridesTab({
  model,
  canWrite,
}: {
  readonly model: GroupModel;
  readonly canWrite: boolean;
}) {
  const detail = useGroupConfigDetail(model.groupId);
  const config = useAutoGroupConfig();
  const [dialog, setDialog] = useState<
    | { readonly kind: "override" }
    | { readonly kind: "clear"; readonly field: TemplateFieldDef }
    | null
  >(null);
  const virtual = model.lifecycle === "virtual";
  const template: OpsAutoGroupTemplateWire | null = virtual
    ? (config.data?.templates.find((entry) => entry.kind === model.templateKind) ?? null)
    : (detail.data?.template ?? null);
  const overrides = virtual ? {} : (detail.data?.overrides ?? {});
  if (template === null)
    return detail.isError || config.isError ? (
      <span className="text-caption text-destructive">
        {opsErrorCode(detail.error ?? config.error)}
      </span>
    ) : (
      <div className="flex flex-col gap-2">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-10 w-full" />
        ))}
      </div>
    );

  const tplLabel = `${template.kind === "asset" ? "Asset" : "Outcome"} template v${String(template.version)}`;
  const overridden = TEMPLATE_FIELDS.filter((field) => overrideSliceOf(field, overrides) !== null);
  const writable = canWrite && !virtual && model.lifecycle === "active";
  return (
    <>
      <div className="flex items-center gap-3">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-label font-semibold">
            {virtual
              ? `${tplLabel} · nothing overridden`
              : `${tplLabel} · ${String(overridden.length)} of ${String(TEMPLATE_FIELDS.length)} fields overridden`}
          </span>
          <span className="text-caption text-muted-foreground">
            Overridden fields keep this group’s value when the template changes. Clear one to follow
            the template again.
          </span>
        </span>
        {writable && (
          <Button
            type="button"
            variant="outline"
            size="small"
            onClick={() => setDialog({ kind: "override" })}
          >
            Override a field…
          </Button>
        )}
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
          <span role="columnheader">{tplLabel.replace(" template", "")}</span>
          <span role="columnheader">This group</span>
          <span role="columnheader" className="text-right">
            <span className="sr-only">Actions</span>
          </span>
        </div>
        {TEMPLATE_SECTIONS.map((section) => (
          <div key={section.label} role="rowgroup">
            <div role="row" className="pt-4 pb-1">
              <span role="cell" className="text-caption text-muted-foreground font-medium">
                {section.label}
              </span>
            </div>
            {section.fields.map((field) => {
              const own = overrideSliceOf(field, overrides);
              const on = own !== null;
              return (
                <div
                  key={field.id}
                  role="row"
                  className={cn(
                    "grid min-h-10 items-center gap-x-4 py-1 shadow-[inset_0_-1px_0_var(--color-hair)]",
                    COLS,
                    on && "bg-info/5",
                  )}
                >
                  <span role="cell" className="text-label flex min-w-0 items-center gap-2">
                    {on && (
                      <span aria-hidden="true" className="bg-info size-1.5 shrink-0 rounded-full" />
                    )}
                    <span className="truncate">{field.label}</span>
                  </span>
                  <span
                    role="cell"
                    className={cn(
                      "text-label truncate",
                      on ? "text-muted-foreground line-through" : "text-foreground",
                    )}
                    title={field.format(templateSliceOf(field, template))}
                  >
                    {field.format(templateSliceOf(field, template))}
                  </span>
                  <span
                    role="cell"
                    className={cn(
                      "text-label truncate",
                      on ? "text-foreground font-semibold" : "text-muted-foreground",
                    )}
                  >
                    {on
                      ? field.format({
                          ...templateSliceOf(field, template),
                          ...own,
                        })
                      : "Follows template"}
                  </span>
                  <span role="cell" className="text-right">
                    {on && writable && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="small"
                        aria-label={`Clear override: ${field.label}`}
                        onClick={() => setDialog({ kind: "clear", field })}
                      >
                        Clear
                      </Button>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {dialog !== null && model.groupId !== null && (
        <OverrideDialog
          groupId={model.groupId}
          target={`${model.name}${model.groupKey === null ? "" : ` · ${model.groupKey}`}`}
          template={template}
          clear={dialog.kind === "clear" ? dialog.field : null}
          current={dialog.kind === "clear" ? overrideSliceOf(dialog.field, overrides) : null}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}

function OverrideDialog({
  groupId,
  target,
  template,
  clear,
  current,
  onClose,
}: {
  readonly groupId: string;
  readonly target: string;
  readonly template: OpsAutoGroupTemplateWire;
  /** 清除哪个字段；null = 覆盖一个字段。 */
  readonly clear: TemplateFieldDef | null;
  readonly current: Record<string, unknown> | null;
  readonly onClose: () => void;
}) {
  const mutation = useTemplateOverrideMutation(groupId);
  const [fieldId, setFieldId] = useState(TEMPLATE_FIELDS[3]?.id ?? "rules");
  const field = clear ?? templateFieldOf(fieldId);
  const [values, setValues] = useState<Record<string, string>>({});
  const note = useRequiredNote();
  if (field === null) return null;
  const tplSlice = templateSliceOf(field, template);
  const text = values[field.id] ?? field.editText(tplSlice);
  const parsed = clear === null ? field.parse(text) : null;
  const valueError = parsed !== null && "error" in parsed ? parsed.error : null;
  const confirm = () => {
    const reason = note.take();
    if (reason === null || (parsed !== null && "error" in parsed)) return;
    mutation.mutate(
      {
        field: field.id,
        value: parsed === null ? null : parsed.slice,
        note: reason,
      },
      {
        onSuccess: () => {
          onClose();
          toast.success(clear === null ? "Override saved." : "Override cleared.");
        },
      },
    );
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent role="alertdialog">
        <DialogHeader>
          <DialogTitle>
            {clear === null ? "Override a template field" : "Clear this override?"}
          </DialogTitle>
          <DialogDescription className="text-body-lg">
            {clear === null
              ? "This group stops following the template for this field until you clear it."
              : "The field goes back to the template value and follows future template changes."}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <div className="text-label bg-fill-3 rounded-control flex flex-col gap-0.5 px-3 py-2">
            <span className="text-muted-foreground">{clear === null ? "Group" : clear.label}</span>
            <span className="text-body truncate">
              {clear === null || current === null
                ? target
                : `${clear.format({ ...tplSlice, ...current })} → ${clear.format(tplSlice)} (template)`}
            </span>
          </div>
          {clear === null && (
            <Field data-invalid={valueError !== null}>
              <div className="grid grid-cols-2 gap-3">
                <Field>
                  <FieldLabel id="ops-override-field">Field</FieldLabel>
                  <Select value={fieldId} onValueChange={setFieldId}>
                    <SelectTrigger
                      variant="filled"
                      size="default"
                      aria-labelledby="ops-override-field"
                      className="w-full"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {TEMPLATE_FIELDS.map((option) => (
                          <SelectItem key={option.id} value={option.id}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="ops-override-value">Value</FieldLabel>
                  {field.multiline === true ? (
                    <Textarea
                      id="ops-override-value"
                      rows={4}
                      value={text}
                      onChange={(event) => setValues({ ...values, [field.id]: event.target.value })}
                    />
                  ) : (
                    <Input
                      id="ops-override-value"
                      variant="inside"
                      value={text}
                      aria-invalid={valueError !== null || undefined}
                      destructive={valueError !== null}
                      onChange={(event) => setValues({ ...values, [field.id]: event.target.value })}
                    />
                  )}
                </Field>
              </div>
              <FieldDescription>
                Template value: {field.format(tplSlice)}. Allowed: {field.hint}.
              </FieldDescription>
              {valueError !== null && <FieldError>{valueError}</FieldError>}
            </Field>
          )}
          <OpsNoteField
            id="ops-group-override-note"
            note={note}
            rows={3}
            placeholder="Why? This goes into the group audit."
            error={mutation.isError ? opsErrorCode(mutation.error) : null}
          />
          <span className="text-caption text-muted-foreground">
            {clear === null
              ? "Takes effect in this group right away. Logged to the group audit."
              : "Logged to the group audit under your name."}
          </span>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" size="small" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="small"
            loading={mutation.isPending}
            onClick={confirm}
          >
            {clear === null ? "Save override" : "Clear override"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
