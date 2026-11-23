/**
 * 运营人员六种弹窗（照 `web-ops-operators` 稿，SIGLA-2347）：加人 / 改角色 / 停用 / 启用 / 绑定 / 解绑运营账号。
 * 每个写动作必填 Note（写进 `ops_audit.reason`）；字段错误与并发冲突都在弹窗内提示、不关弹窗。
 */
import { useState } from "react";
import { z } from "zod";

import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";

import {
  OPERATOR_ROLE_LABEL,
  opsErrorCode,
  type OperatorRole,
  type OperatorWire,
  type OpsNamesWire,
} from "../../platform/opsApi";
import { useRequiredNote } from "../../platform/useRequiredNote";
import { OpsNoteField } from "../../shell/OpsNoteField";
import {
  AddOperatorFields,
  BindAccountField,
  DialogAlertBox,
  RolePicker,
} from "./OperatorDialogParts";
import {
  accountHandleOf,
  defaultNewRole,
  firstFieldErrors,
  operatorDialogError,
  withoutField,
  type AddField,
  type DialogAlert,
  type OperatorDialogKind,
} from "./operatorsView";
import { useAccountPreview, useOperatorAction, type OperatorAction } from "./useOperators";

const addSchema = z.object({
  displayName: z.string().trim().min(1, "Add a display name.").max(60),
  email: z.email("Enter a valid email."),
});

interface DialogCopy {
  readonly title: string;
  readonly body: string;
  readonly targetLabel?: string;
  readonly target?: string;
  readonly bullets?: readonly string[];
  readonly confirm: string;
  readonly destructive?: boolean;
  readonly placeholder: string;
  readonly foot: string;
}

function copyOf(
  kind: OperatorDialogKind,
  operator: OperatorWire | null,
  context: { readonly role: OperatorRole; readonly handle: string | null },
): DialogCopy {
  const name = operator?.displayName ?? "";
  const current = operator === null ? "" : OPERATOR_ROLE_LABEL[operator.role];
  switch (kind) {
    case "add":
      return {
        title: "Add an operator",
        body: "They can sign in to Sigla Ops as soon as you add them, if their registered email is active.",
        confirm: "Add operator",
        placeholder: "Why are they getting access? e.g. joined the trust and safety team",
        foot: "Bind an operator account afterwards from the row’s menu if they’ll post in groups.",
      };
    case "role":
      return {
        title: `Change ${name}’s role?`,
        body: `${current} → ${OPERATOR_ROLE_LABEL[context.role]}. It applies on their next request in Sigla Ops.`,
        targetLabel: "Operator",
        target: `${name} · ${current}`,
        confirm: "Change role",
        placeholder: "Why? This goes into the audit log.",
        foot: "Their operator account can do the same things in groups whatever the role. Platform actions always happen here.",
      };
    case "disable":
      return {
        title: `Disable ${name}?`,
        body: "They lose Sigla Ops at once. Nothing they did is undone.",
        targetLabel: "Operator",
        target: `${name} · ${current}${context.handle === null ? "" : ` · operator account ${context.handle}`}`,
        bullets: [
          context.handle === null
            ? "They have no operator account, so nothing changes in groups."
            : `${context.handle} loses its operator badge and powers within 60 seconds. Its open connections are downgraded.`,
          "Reports they claimed go back to the queue.",
          "They stay in this list so the audit can still name them. You can enable them again.",
        ],
        confirm: "Disable",
        destructive: true,
        placeholder: "Why? e.g. left the company",
        foot: "To stop them signing in to anything, also disable their registered email.",
      };
    case "enable":
      return {
        title: `Enable ${name}?`,
        body: `They can use Sigla Ops again as ${current}, if they can still sign in with their registered email and authenticator.`,
        targetLabel: "Operator",
        target: `${name} · ${current} · disabled`,
        confirm: "Enable",
        placeholder: "Why are they coming back?",
        foot:
          context.handle === null
            ? ""
            : `${context.handle} gets its operator powers back within 60 seconds.`,
      };
    case "bind":
      return {
        title: `Bind an operator account to ${name}`,
        body: "That Sigla account posts with an operator badge and can moderate inside groups. Its actions are logged under this operator.",
        targetLabel: "Operator",
        target: `${name} · ${current}`,
        confirm: "Bind account",
        placeholder: "Why? This goes into the audit log.",
        foot: "The account’s trading badges and public performance are switched off while it’s bound.",
      };
    case "unbind":
      return {
        title: `Unbind ${context.handle ?? "the account"} from ${name}?`,
        body: "It becomes an ordinary Sigla account. Its past group actions stay logged under this operator.",
        targetLabel: "Operator account",
        target: `${context.handle ?? ""} · bound to ${name}`,
        confirm: "Unbind",
        destructive: true,
        placeholder: "Why? e.g. replacing a lost device",
        foot: "It loses the operator badge and powers within 60 seconds.",
      };
  }
}

/** 成功 toast（沿用稿上的口吻：「Rev One added」）。 */
function successText(action: OperatorAction, handle: string | null, bound: string): string {
  switch (action.kind) {
    case "add":
      return `${action.input.displayName.trim()} added`;
    case "role":
      return `${action.operator.displayName} is now ${OPERATOR_ROLE_LABEL[action.role]}`;
    case "disable":
      return `${action.operator.displayName} disabled`;
    case "enable":
      return `${action.operator.displayName} enabled`;
    case "bind":
      return `${bound} bound to ${action.operator.displayName}`;
    case "unbind":
      return `${handle ?? "Account"} unbound from ${action.operator.displayName}`;
  }
}

export function OperatorDialog({
  kind,
  operator,
  directory,
  accounts,
  onClose,
  onDone,
}: {
  readonly kind: OperatorDialogKind;
  /** 加人时为 null，其余是被操作的那一行。 */
  readonly operator: OperatorWire | null;
  readonly directory: readonly OperatorWire[];
  readonly accounts: OpsNamesWire["users"];
  readonly onClose: () => void;
  readonly onDone: (message: string) => void;
}) {
  const action = useOperatorAction();
  const note = useRequiredNote();
  const [role, setRole] = useState<OperatorRole>(
    kind === "add" ? "reviewer" : defaultNewRole(operator?.role ?? "reviewer"),
  );
  const [fields, setFields] = useState({
    displayName: "",
    email: "",
  });
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<AddField, string>>>({});
  const [accountQuery, setAccountQuery] = useState("");
  const [lookedUp, setLookedUp] = useState("");
  const [accountError, setAccountError] = useState<string | null>(null);
  const [alert, setAlert] = useState<DialogAlert | null>(null);
  const preview = useAccountPreview(kind === "bind" ? lookedUp : "");

  const handle =
    operator?.personaUserId === null || operator === null
      ? null
      : accountHandleOf(accounts, operator.personaUserId);
  const copy = copyOf(kind, operator, { role, handle });
  const previewUser = preview.data?.users[0] ?? null;

  const actionOf = (): OperatorAction | null => {
    if (kind === "add") {
      const parsed = addSchema.safeParse(fields);
      if (!parsed.success) {
        setFieldErrors(firstFieldErrors(parsed.error.issues));
        return null;
      }
      return { kind: "add", input: { ...parsed.data, role } };
    }
    if (operator === null) return null;
    if (kind === "role") return { kind: "role", operator, role };
    if (kind === "bind") {
      const user = accountQuery.trim();
      if (user === "") {
        setAccountError("Enter a username, user ID or wallet address.");
        return null;
      }
      return { kind: "bind", operator, user };
    }
    return { kind, operator };
  };

  const confirm = () => {
    setAlert(null);
    const next = actionOf();
    const trimmed = note.take();
    if (next === null || trimmed === null) return;
    // 被拒提示里按 handle 称呼账号（查到了的话），否则用输入的原文。
    const accountLabel =
      previewUser === null
        ? accountQuery.trim()
        : accountHandleOf({ [previewUser.userId]: previewUser }, previewUser.userId);
    action.mutate(
      { action: next, note: trimmed },
      {
        onSuccess: (result) => {
          const bound =
            "operator" in result && result.operator.personaUserId !== null
              ? accountHandleOf(
                  previewUser === null
                    ? accounts
                    : { [previewUser.userId]: previewUser, ...accounts },
                  result.operator.personaUserId,
                )
              : accountLabel;
          onDone(successText(next, handle, bound));
        },
        onError: (error) => {
          const holder =
            previewUser === null
              ? null
              : (directory.find((item) => item.personaUserId === previewUser.userId)?.displayName ??
                null);
          const shown = operatorDialogError(opsErrorCode(error), {
            accountLabel,
            accountHolder: holder,
          });
          if (shown.kind === "alert") setAlert(shown.alert);
          else if (shown.field === "email")
            setFieldErrors((current) => ({
              ...current,
              email: shown.message,
            }));
          else setAccountError(shown.message);
        },
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent role="alertdialog" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription className="text-body-lg">{copy.body}</DialogDescription>
        </DialogHeader>
        <div className="flex min-w-0 flex-col gap-4">
          {copy.target !== undefined && (
            <div className="text-label bg-fill-3 rounded-control flex flex-col gap-0.5 px-3 py-2">
              <span className="text-muted-foreground">{copy.targetLabel}</span>
              <span className="text-body break-words">{copy.target}</span>
            </div>
          )}

          {kind === "add" && (
            <div className="flex flex-col gap-3.5">
              <AddOperatorFields
                fields={fields}
                errors={fieldErrors}
                onChange={(field, value) => {
                  setFields({ ...fields, [field]: value });
                  setFieldErrors(withoutField(fieldErrors, field));
                }}
              />
              <RolePicker label="Role" role={role} onChange={setRole} />
            </div>
          )}

          {kind === "role" && <RolePicker label="New role" role={role} onChange={setRole} />}

          {kind === "bind" && (
            <BindAccountField
              query={accountQuery}
              lookedUp={lookedUp}
              isPending={preview.isPending}
              user={previewUser}
              error={accountError}
              onQuery={(value) => {
                setAccountQuery(value);
                setAccountError(null);
              }}
              onLookUp={() => setLookedUp(accountQuery.trim())}
            />
          )}

          {copy.bullets !== undefined && (
            <ul className="text-label text-muted-foreground m-0 flex list-inside list-disc flex-col gap-1 p-0">
              {copy.bullets.map((bullet) => (
                <li key={bullet}>{bullet}</li>
              ))}
            </ul>
          )}

          <OpsNoteField id="ops-op-note" note={note} placeholder={copy.placeholder} />
          {alert !== null && <DialogAlertBox alert={alert} />}

          {copy.foot !== "" && (
            <span className="text-caption text-muted-foreground">{copy.foot}</span>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" size="small" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant={copy.destructive === true ? "destructive" : "primary"}
            size="small"
            loading={action.isPending}
            onClick={confirm}
          >
            {copy.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
