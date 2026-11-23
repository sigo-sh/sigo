/**
 * 运营写动作的必填备注（ADR-0283 §7：进 `ops_audit.reason`）：所有弹窗共用一个输入框与一个「空备注不放行」判据。
 * 布局走 uikit `Field`（`data-invalid` + `aria-invalid` + `FieldError`），不手搓 label / alert。
 */
import { Field, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { Textarea } from "@sigla/uikit/ui/textarea";

import type { RequiredNote } from "../platform/useRequiredNote";

export function OpsNoteField({
  id,
  label = "Note",
  note,
  placeholder,
  rows = 2,
  missingText = "Add a note before you confirm.",
  error = null,
}: {
  readonly id: string;
  /** 模板发布叫 Reason，其余叫 Note。 */
  readonly label?: string;
  readonly note: RequiredNote;
  readonly placeholder: string;
  readonly rows?: number;
  /** 空备注时的提示（建群 / 保存词表等按动作改动词）。 */
  readonly missingText?: string;
  /** 服务端拒绝码 / 文案（不关弹窗，显示在备注下）。 */
  readonly error?: string | null;
}) {
  return (
    <Field data-invalid={note.missing || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Textarea
        id={id}
        rows={rows}
        value={note.note}
        aria-invalid={note.missing || undefined}
        placeholder={placeholder}
        onChange={(event) => note.setNote(event.target.value)}
      />
      {note.missing && <FieldError>{missingText}</FieldError>}
      {error !== null && <FieldError>{error}</FieldError>}
    </Field>
  );
}
