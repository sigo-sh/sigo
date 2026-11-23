/**
 * 运营处置的确认弹窗（照 `web-ops-report` 稿的处置弹窗，用户 / 群页沿用；SIGLA-2344 / 2345，review B8 合并为一份）：
 * 目标一行 + 可选提示 / 期限 / 原因类别 / 成员输入 + 必填备注（ADR-0283 §7）。举报处置与用户 / 群页共用。
 */
import { useState } from "react";

import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@sigla/uikit/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@sigla/uikit/ui/toggle-group";

import type { ReportReason } from "../platform/opsApi";
import { REASON_LABEL, REPORT_REASONS } from "../platform/opsLabels";
import type { DurationOption } from "../platform/opsRoles";
import { useRequiredNote } from "../platform/useRequiredNote";
import { OpsIcon } from "./OpsIcon";
import { OpsNoteField } from "./OpsNoteField";

export interface OpsActionCopy {
  readonly title: string;
  readonly body: string;
  readonly targetLabel: string;
  readonly target: string;
  readonly confirm: string;
  readonly destructive: boolean;
  readonly foot: string;
  readonly notePlaceholder: string;
  /** 蓝色提示行（运营账号撤权等）。 */
  readonly info?: string;
  /** 期限档位（禁言 / 撤权）。 */
  readonly durations?: {
    readonly options: readonly DurationOption[];
    readonly initial: string;
    readonly caption: string;
  };
  /** 处置类动作的原因类别（默认值）。 */
  readonly reason?: ReportReason;
  /** 任命：成员输入框。 */
  readonly member?: { readonly caption: string };
}

export interface OpsActionSubmit {
  readonly note: string;
  readonly reason: ReportReason | null;
  readonly durationSeconds: number | null;
  readonly member: string;
}

export function OpsActionDialog({
  copy,
  pending,
  error = null,
  onCancel,
  onConfirm,
}: {
  readonly copy: OpsActionCopy;
  readonly pending: boolean;
  /** 服务端拒绝时在弹窗内提示（不关弹窗）。 */
  readonly error?: string | null;
  readonly onCancel: () => void;
  readonly onConfirm: (input: OpsActionSubmit) => void;
}) {
  const [reason, setReason] = useState<ReportReason>(copy.reason ?? "other");
  const note = useRequiredNote();
  const [member, setMember] = useState("");
  const [duration, setDuration] = useState(copy.durations?.initial ?? "");
  const confirm = () => {
    const text = note.take();
    if (text === null) return;
    const picked = copy.durations?.options.find((option) => option.key === duration);
    onConfirm({
      note: text,
      reason: copy.reason === undefined ? null : reason,
      durationSeconds: picked?.seconds ?? null,
      member: member.trim(),
    });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent role="alertdialog">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription className="text-body-lg">{copy.body}</DialogDescription>
        </DialogHeader>
        <FieldGroup className="gap-4">
          <div className="text-label bg-fill-3 rounded-control flex flex-col gap-0.5 px-3 py-2">
            <span className="text-muted-foreground">{copy.targetLabel}</span>
            <span className="text-body truncate">{copy.target}</span>
          </div>
          {copy.info !== undefined && (
            <Alert role="note" className="text-caption px-3 py-2">
              <OpsIcon name="info" size={14} strokeWidth={2} className="text-info" />
              <AlertDescription>{copy.info}</AlertDescription>
            </Alert>
          )}
          {copy.member !== undefined && (
            <Field>
              <FieldLabel htmlFor="ops-action-member">Member</FieldLabel>
              <Input
                id="ops-action-member"
                variant="inside"
                value={member}
                placeholder="@username or user ID"
                onChange={(event) => setMember(event.target.value)}
              />
              <FieldDescription>{copy.member.caption}</FieldDescription>
            </Field>
          )}
          {copy.durations !== undefined && (
            <Field>
              <FieldLabel id="ops-action-duration">Duration</FieldLabel>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                spacing={1.5}
                aria-labelledby="ops-action-duration"
                value={duration}
                onValueChange={(value) => {
                  if (value !== "") setDuration(value);
                }}
                className="flex-wrap"
              >
                {copy.durations.options.map((option) => (
                  <ToggleGroupItem key={option.key} value={option.key}>
                    {option.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <FieldDescription>{copy.durations.caption}</FieldDescription>
            </Field>
          )}
          {copy.reason !== undefined && (
            <Field>
              <FieldLabel id="ops-action-reason">Reason category</FieldLabel>
              <Select value={reason} onValueChange={(value) => setReason(value as ReportReason)}>
                <SelectTrigger
                  variant="filled"
                  size="default"
                  aria-labelledby="ops-action-reason"
                  className="w-full"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {REPORT_REASONS.map((value) => (
                      <SelectItem key={value} value={value}>
                        {REASON_LABEL[value]}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          )}
          <OpsNoteField
            id="ops-action-note"
            note={note}
            rows={3}
            placeholder={copy.notePlaceholder}
            error={error}
          />
          <span className="text-caption text-muted-foreground">{copy.foot}</span>
        </FieldGroup>
        <DialogFooter>
          <Button type="button" variant="outline" size="small" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="button"
            variant={copy.destructive ? "destructive" : "primary"}
            size="small"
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
