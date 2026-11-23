/** 运营人员弹窗的分块（SIGLA-2347）：加人字段、角色分段、绑定账号查找与预览、被拒提示（必填备注走 shell `OpsNoteField`）。 */
import type { ReactNode } from "react";

import { cn } from "@sigla/uikit";
import { Alert, AlertDescription, AlertTitle } from "@sigla/uikit/ui/alert";
import { Field, FieldDescription, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import {
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "@sigla/uikit/ui/segmented-toggle-group";

import { OPERATOR_ROLE_LABEL, OPERATOR_ROLES, type OperatorRole } from "../../platform/opsApi";
import { initialsOf } from "../../platform/opsAvatar";
import { OpsIcon } from "../../shell/OpsIcon";
import { ROLE_HELP, type AddField, type AddFieldErrors, type DialogAlert } from "./operatorsView";

function LabeledField({
  id,
  label,
  error,
  help,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly error: string | undefined;
  readonly help?: string;
  readonly children: ReactNode;
}) {
  return (
    <Field data-invalid={error !== undefined} className="min-w-0">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children}
      {error !== undefined && <FieldError>{error}</FieldError>}
      {help !== undefined && <FieldDescription>{help}</FieldDescription>}
    </Field>
  );
}

const ADD_INPUTS: Record<
  AddField,
  { readonly label: string; readonly type: string; readonly placeholder: string }
> = {
  displayName: { label: "Display name", type: "text", placeholder: "e.g. Rev One" },
  email: { label: "Email", type: "email", placeholder: "name@sigla.pro" },
};

export function AddOperatorFields({
  fields,
  errors,
  onChange,
}: {
  readonly fields: Record<AddField, string>;
  readonly errors: AddFieldErrors;
  readonly onChange: (field: AddField, value: string) => void;
}) {
  const input = (field: AddField) => (
    <LabeledField
      id={`ops-op-${field}`}
      label={ADD_INPUTS[field].label}
      error={errors[field]}
      {...(field === "email"
        ? { help: "This is what sign-in matches on. It must be unique in the directory." }
        : {})}
    >
      <Input
        id={`ops-op-${field}`}
        type={ADD_INPUTS[field].type}
        value={fields[field]}
        placeholder={ADD_INPUTS[field].placeholder}
        aria-invalid={errors[field] !== undefined || undefined}
        onChange={(event) => onChange(field, event.target.value)}
      />
    </LabeledField>
  );
  return (
    <>
      <div className="grid grid-cols-2 gap-x-3">
        {input("displayName")}
        {input("email")}
      </div>
    </>
  );
}

export function RolePicker({
  label,
  role,
  onChange,
}: {
  readonly label: string;
  readonly role: OperatorRole;
  readonly onChange: (role: OperatorRole) => void;
}) {
  return (
    <Field>
      <FieldLabel id="ops-op-role-label">{label}</FieldLabel>
      <SegmentedToggleGroup
        type="single"
        aria-labelledby="ops-op-role-label"
        value={role}
        className="w-fit"
        onValueChange={(next) => {
          if (next !== "") onChange(next as OperatorRole);
        }}
      >
        {OPERATOR_ROLES.map((item) => (
          <SegmentedToggleGroupItem key={item} value={item} className="h-6 px-3">
            {OPERATOR_ROLE_LABEL[item]}
          </SegmentedToggleGroupItem>
        ))}
      </SegmentedToggleGroup>
      <FieldDescription>{ROLE_HELP[role]}</FieldDescription>
    </Field>
  );
}

interface PreviewUser {
  readonly userId: string;
  readonly username: string | null;
  readonly displayName: string | null;
  readonly createdAt: string;
}

/** 绑定弹窗：按用户名 / userId / 钱包地址找账号（回车或失焦才查），查到就显示账号卡片。 */
export function BindAccountField({
  query,
  lookedUp,
  isPending,
  user,
  error,
  onQuery,
  onLookUp,
}: {
  readonly query: string;
  readonly lookedUp: string;
  readonly isPending: boolean;
  readonly user: PreviewUser | null;
  readonly error: string | null;
  readonly onQuery: (value: string) => void;
  readonly onLookUp: () => void;
}) {
  return (
    <Field data-invalid={error !== null}>
      <FieldLabel htmlFor="ops-op-account">Sigla account</FieldLabel>
      <Input
        id="ops-op-account"
        type="search"
        variant="inside"
        size="md"
        leftIcon={<OpsIcon name="search" size={16} strokeWidth={2} />}
        placeholder="Username, user ID or wallet address"
        value={query}
        aria-invalid={error !== null || undefined}
        onChange={(event) => onQuery(event.target.value)}
        onBlur={onLookUp}
        onKeyDown={(event) => {
          if (event.key === "Enter") onLookUp();
        }}
      />
      {lookedUp !== "" && (
        <AccountPreview isPending={isPending} user={user} hasError={error !== null} />
      )}
      {error !== null && <FieldError>{error}</FieldError>}
      <FieldDescription>
        Use a dedicated account with its own wallet, not their trading account. One account per
        operator, and an account can belong to only one operator.
      </FieldDescription>
    </Field>
  );
}

/** 弹窗内的被拒提示（并发冲突、权限变化等），不关弹窗。 */
export function DialogAlertBox({ alert }: { readonly alert: DialogAlert }) {
  return (
    <Alert role="alert" variant="destructive" className="px-3 py-2.5">
      <OpsIcon name="warning" size={14} strokeWidth={2} />
      <AlertTitle>{alert.title}</AlertTitle>
      <AlertDescription className="text-caption">{alert.body}</AlertDescription>
    </Alert>
  );
}

/** 绑定弹窗里查到的账号卡片（头像首字母、名字 · 用户名、userId、加入时间）。 */
function AccountPreview({
  isPending,
  user,
  hasError,
}: {
  readonly isPending: boolean;
  readonly user: PreviewUser | null;
  readonly hasError: boolean;
}) {
  if (isPending)
    return <span className="text-caption text-muted-foreground px-3 py-2.5">Looking up…</span>;
  if (user === null) return null;
  const name = [user.displayName, user.username === null ? null : `@${user.username}`]
    .filter((part) => part !== null)
    .join(" · ");
  const joined = new Date(user.createdAt).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  return (
    <div
      className={cn(
        "rounded-container flex items-center gap-2.5 px-3 py-2.5 ring-1 ring-inset",
        hasError ? "ring-destructive/40" : "ring-hair",
      )}
    >
      <span
        aria-hidden="true"
        className="text-caption bg-chart-5 text-on-fill flex size-7 shrink-0 items-center justify-center rounded-full font-semibold"
      >
        {initialsOf(name === "" ? user.userId : name)}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-label font-medium">{name === "" ? "No name" : name}</span>
        <span className="text-caption text-muted-foreground font-mono break-all">
          {user.userId}
        </span>
      </span>
      <span className="text-caption text-muted-foreground shrink-0">Joined {joined}</span>
    </div>
  );
}
