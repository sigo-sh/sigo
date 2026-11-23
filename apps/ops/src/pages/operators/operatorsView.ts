/**
 * 运营人员页的纯文案与派生（照 `web-ops-operators` 稿，SIGLA-2347）：角色说明、角色色、弹窗文案、错误码 → 弹窗内提示。
 * 字段错误挂在对应输入框下，并发冲突画成弹窗内的被拒提示（2317 第 4 批裁决 4：都不关弹窗）。
 */
import type { OperatorRole, OperatorWire, OpsNamesWire } from "../../platform/opsApi";

export const ROLE_HELP: Record<OperatorRole, string> = {
  reviewer: "Handles reports and appeals, and suspends social access for up to 30 days.",
  lead: "Everything a reviewer does, plus group labels and takedowns, bindings, templates, platform lists and suspensions with no end date.",
  access_admin:
    "Everything a lead does, plus adding operators, changing roles and binding operator accounts.",
};

/** 角色胶囊配色（类名写全，Tailwind 才扫得到）。 */
export const ROLE_PILL: Record<OperatorRole, string> = {
  reviewer: "bg-fill-2 text-muted-foreground",
  lead: "bg-info/14 text-info",
  access_admin: "bg-warning/14 text-warning",
};

export type OperatorDialogKind = "add" | "role" | "disable" | "enable" | "bind" | "unbind";

/** 行菜单项：六种目录弹窗 + 重置他人 TOTP（后者走独立弹窗，不写目录）。 */
export type OperatorMenuKind = OperatorDialogKind | "reset_totp";

export type OperatorStatusFilter = "all" | "active" | "disabled";

/** 运营账号的显示 handle：有用户名用 `@用户名`，否则显示名，再不行用 ID 前 8 位。 */
export function accountHandleOf(accounts: OpsNamesWire["users"], userId: string): string {
  const name = accounts[userId];
  if (name?.username) return `@${name.username}`;
  if (name?.displayName) return name.displayName;
  return `${userId.slice(0, 8)}…`;
}

export function shortUserId(userId: string): string {
  return `${userId.slice(0, 8)}…${userId.slice(-4)}`;
}

/** 行菜单项：自己那行只有绑定 / 解绑（不能改自己的角色、状态或重置自己的 TOTP）。 */
export function menuItemsOf(
  operator: OperatorWire,
  isSelf: boolean,
): readonly { readonly kind: OperatorMenuKind; readonly label: string }[] {
  const account =
    operator.personaUserId === null
      ? ({ kind: "bind", label: "Bind operator account…" } as const)
      : ({ kind: "unbind", label: "Unbind operator account…" } as const);
  if (isSelf) return [account];
  return [
    { kind: "role", label: "Change role…" },
    account,
    { kind: "reset_totp", label: "Reset TOTP…" },
    operator.status === "active"
      ? { kind: "disable", label: "Disable…" }
      : { kind: "enable", label: "Enable…" },
  ];
}

/** 改角色弹窗的默认目标：Reviewer / Access admin → Lead，Lead → Access admin。 */
export function defaultNewRole(current: OperatorRole): OperatorRole {
  return current === "lead" ? "access_admin" : "lead";
}

export interface DialogAlert {
  readonly title: string;
  readonly body: string;
}

/** 服务端拒绝 → 弹窗内显示在哪：字段下（`field`）或弹窗底部的被拒提示（`alert`）。 */
export type OperatorDialogError =
  | { readonly kind: "field"; readonly field: "email" | "account"; readonly message: string }
  | { readonly kind: "alert"; readonly alert: DialogAlert };

export function operatorDialogError(
  code: string,
  context: { readonly accountLabel: string; readonly accountHolder: string | null },
): OperatorDialogError {
  switch (code) {
    case "OPERATOR_EMAIL_TAKEN":
      return {
        kind: "field",
        field: "email",
        message: "That email is already in the directory.",
      };
    case "OPERATOR_ACCOUNT_TAKEN":
      return {
        kind: "field",
        field: "account",
        message:
          context.accountHolder === null
            ? `${context.accountLabel} is already another operator’s account. Unbind it there first.`
            : `${context.accountLabel} is already the operator account of ${context.accountHolder}. Unbind it there first.`,
      };
    case "USER_NOT_FOUND":
      return {
        kind: "field",
        field: "account",
        message: "No Sigla account matches that. Use an exact username, user ID or wallet address.",
      };
    case "USER_DEACTIVATED":
      return {
        kind: "field",
        field: "account",
        message: "That account is deactivated. Pick an active one.",
      };
    case "OPERATOR_SELF_CHANGE":
      return {
        kind: "alert",
        alert: {
          title: "You can’t change your own role or status",
          body: "Ask another access admin to do it. (409 OPERATOR_SELF_CHANGE)",
        },
      };
    case "OPERATOR_LAST_ACCESS_ADMIN":
      return {
        kind: "alert",
        alert: {
          title: "There has to be at least one active access admin",
          body: "The directory changed while this was open, and this would leave none. Make someone else an access admin first, then try again.",
        },
      };
    case "OPERATOR_ACCOUNT_BOUND":
      return {
        kind: "alert",
        alert: {
          title: "This operator already has an operator account",
          body: "The directory changed while this was open. Unbind the current account first, then try again.",
        },
      };
    case "OPERATOR_ACCOUNT_NOT_BOUND":
      return {
        kind: "alert",
        alert: {
          title: "That account isn’t bound anymore",
          body: "The directory changed while this was open. Close this and check the list.",
        },
      };
    case "OPERATOR_NOT_FOUND":
      return {
        kind: "alert",
        alert: { title: "That operator no longer exists", body: "Close this and reload the list." },
      };
    case "OPERATOR_FORBIDDEN":
      return {
        kind: "alert",
        alert: {
          title: "Only access admins can manage operators",
          body: "Your role changed while this was open. (403 OPERATOR_FORBIDDEN)",
        },
      };
    default:
      return { kind: "alert", alert: { title: "Couldn’t save", body: code } };
  }
}

// ── 加人表单 ──

export type AddField = "displayName" | "email";

export type AddFieldErrors = Partial<Record<AddField, string>>;

/** 每个字段只留第一条校验错误。 */
export function firstFieldErrors(
  issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[],
): AddFieldErrors {
  const errors: AddFieldErrors = {};
  for (const issue of issues) {
    const field = issue.path[0] as AddField;
    if (errors[field] === undefined) errors[field] = issue.message;
  }
  return errors;
}

export function withoutField(errors: AddFieldErrors, field: AddField): AddFieldErrors {
  const next = { ...errors };
  delete next[field];
  return next;
}
