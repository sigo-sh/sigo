/**
 * 运营人员管理（照 `web-ops-operators` 稿，SIGLA-2347；ADR-0283 §4 §5 §6 §7）：只对权限管理员可见，
 * 审核员 / 主管直链进来显示无权空态。状态筛选；行操作收进「…」菜单（改角色、停用 / 启用、绑定 / 解绑运营账号）；
 * 自己那行不能改角色、不能停用，但能绑定 / 解绑自己的运营账号。行不删除，审计要一直能解析出是谁。
 */
import { useState } from "react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { toast } from "@sigla/uikit/ui/sonner";

import {
  OPERATOR_ROLE_LABEL,
  opsErrorCode,
  type OperatorWire,
  type OpsMeWire,
  type OpsNamesWire,
} from "../../platform/opsApi";
import { avatarClassOf, initialsOf } from "../../platform/opsAvatar";
import { roleAtLeast } from "../../platform/opsRoles";
import { shortDate } from "../../platform/opsTime";
import { OpsEmpty } from "../../shell/OpsEmpty";
import { OpsIcon } from "../../shell/OpsIcon";
import { OpsPageFrame } from "../../shell/OpsPageFrame";
import { OpsTab, OpsTabs } from "../../shell/OpsTabs";
import { OperatorDialog } from "./OperatorDialog";
import {
  accountHandleOf,
  menuItemsOf,
  ROLE_PILL,
  shortUserId,
  type OperatorMenuKind,
  type OperatorStatusFilter,
} from "./operatorsView";
import { ResetTotpDialog } from "./ResetTotpDialog";
import { useOperators } from "./useOperators";

const COLS = "grid-cols-[minmax(0,1fr)_132px_88px_176px_128px_28px]";

const TABS: readonly {
  readonly key: OperatorStatusFilter;
  readonly label: string;
}[] = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "disabled", label: "Disabled" },
];

export function OperatorsPage({ self }: { readonly self: OpsMeWire }) {
  const allowed = roleAtLeast(self.role, "access_admin");
  const directory = useOperators(allowed);
  const [status, setStatus] = useState<OperatorStatusFilter>("all");
  const [dialog, setDialog] = useState<{
    readonly kind: OperatorMenuKind;
    readonly operatorId: string | null;
  } | null>(null);

  const operators = directory.data?.operators ?? [];
  const accounts = directory.data?.accounts ?? {};
  const shown = operators.filter((item) => status === "all" || item.status === status);
  const target =
    dialog?.operatorId == null
      ? null
      : (operators.find((item) => item.operatorId === dialog.operatorId) ?? null);
  // 服务端兜底 403（角色在会话期间被改）：同一个无权空态。
  const forbidden =
    !allowed || (directory.isError && opsErrorCode(directory.error) === "OPERATOR_FORBIDDEN");

  return (
    <OpsPageFrame operator={self} title="Operators">
      {forbidden ? (
        <OpsEmpty
          icon={<OpsIcon name="lock" size={20} />}
          title="Only access admins can manage operators"
          body="Ask an access admin to add someone, change a role or bind an operator account."
        />
      ) : (
        <>
          <div className="px-page-x flex shrink-0 items-center gap-4 pt-1 pb-3">
            <OpsTabs label="Operator status" value={status} onValueChange={setStatus}>
              {TABS.map((tab) => (
                <OpsTab key={tab.key} value={tab.key}>
                  {tab.label}
                  <span className="text-caption text-muted-foreground font-mono">
                    {
                      operators.filter((item) => tab.key === "all" || item.status === tab.key)
                        .length
                    }
                  </span>
                </OpsTab>
              ))}
            </OpsTabs>
            <span className="flex-1" />
            <Button
              type="button"
              variant="primary"
              size="small"
              onClick={() => setDialog({ kind: "add", operatorId: null })}
            >
              Add operator
            </Button>
          </div>
          <div
            role="note"
            className="text-label bg-fill-3 rounded-container mx-page-x mb-3 flex shrink-0 items-start gap-2 px-3 py-2"
          >
            <OpsIcon
              name="info"
              size={14}
              strokeWidth={2}
              className="text-muted-foreground mt-0.5 shrink-0"
            />
            <span>
              Operators sign in with the email you add here. Operators are never deleted, so the
              audit can always name them. Disable them instead.
            </span>
          </div>
          <div data-thin-scroll className="min-h-0 flex-1 overflow-y-auto">
            {directory.isPending ? (
              <div className="px-page-x flex flex-col gap-2 py-4">
                {[0, 1, 2, 3].map((index) => (
                  <Skeleton key={index} className="h-[60px] w-full" />
                ))}
              </div>
            ) : directory.isError ? (
              <OpsEmpty
                icon={<OpsIcon name="warning" size={20} />}
                title="Couldn’t load operators"
                body={opsErrorCode(directory.error)}
              />
            ) : (
              <div role="table" aria-label="Operators">
                <div
                  role="row"
                  className={cn(
                    "text-caption text-muted-foreground bg-card px-page-x sticky top-0 z-[2] grid min-h-(--row-dense) items-center gap-x-4 shadow-[inset_0_-1px_0_var(--color-hair)]",
                    COLS,
                  )}
                >
                  <span role="columnheader">Operator</span>
                  <span role="columnheader">Role</span>
                  <span role="columnheader">Status</span>
                  <span role="columnheader">Operator account</span>
                  <span role="columnheader">Added</span>
                  <span role="columnheader">
                    <span className="sr-only">Actions</span>
                  </span>
                </div>
                {shown.map((operator) => (
                  <OperatorRow
                    key={operator.operatorId}
                    operator={operator}
                    isSelf={operator.operatorId === self.operatorId}
                    directory={operators}
                    accounts={accounts}
                    onPick={(kind) => setDialog({ kind, operatorId: operator.operatorId })}
                  />
                ))}
                <div className="text-caption text-muted-foreground px-page-x pt-3 pb-6">
                  There is always at least one active access admin. You can’t change your own role
                  or status; ask another access admin. Every change here is in the Audit log.
                </div>
              </div>
            )}
          </div>
        </>
      )}
      {dialog !== null &&
        (dialog.kind === "reset_totp"
          ? target !== null && (
              <ResetTotpDialog
                key={`reset_totp:${target.operatorId}`}
                operator={target}
                onClose={() => setDialog(null)}
                onDone={(message) => {
                  setDialog(null);
                  toast.success(message);
                }}
              />
            )
          : (dialog.kind === "add" || target !== null) && (
              <OperatorDialog
                key={`${dialog.kind}:${dialog.operatorId ?? ""}`}
                kind={dialog.kind}
                operator={target}
                directory={operators}
                accounts={accounts}
                onClose={() => setDialog(null)}
                onDone={(message) => {
                  setDialog(null);
                  toast.success(message);
                }}
              />
            ))}
    </OpsPageFrame>
  );
}

function OperatorRow({
  operator,
  isSelf,
  directory,
  accounts,
  onPick,
}: {
  readonly operator: OperatorWire;
  readonly isSelf: boolean;
  readonly directory: readonly OperatorWire[];
  readonly accounts: OpsNamesWire["users"];
  readonly onPick: (kind: OperatorMenuKind) => void;
}) {
  const active = operator.status === "active";
  const persona = operator.personaUserId;
  const createdBy =
    operator.createdBy === null
      ? "Seeded at setup"
      : (directory.find((item) => item.operatorId === operator.createdBy)?.displayName ??
        operator.createdBy);
  const menuLabel = `Actions for ${operator.displayName}`;
  return (
    <div
      role="row"
      className={cn(
        "px-page-x hover:bg-fill-3 relative grid min-h-[60px] items-center gap-x-4 py-2 shadow-[inset_0_-1px_0_var(--color-hair)]",
        COLS,
        !active && "opacity-64",
      )}
    >
      <span role="cell" className="flex min-w-0 items-center gap-2.5">
        <span
          aria-hidden="true"
          className={cn(
            "text-caption text-on-fill flex size-7 shrink-0 items-center justify-center rounded-full font-semibold",
            avatarClassOf(operator.operatorId),
          )}
        >
          {initialsOf(operator.displayName)}
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="text-body truncate font-medium">{operator.displayName}</span>
            {isSelf && (
              <span className="text-caption bg-info/14 text-info shrink-0 rounded-full px-1.5 font-medium">
                You
              </span>
            )}
          </span>
          <span className="text-caption text-muted-foreground break-all">{operator.email}</span>
        </span>
      </span>
      <span role="cell" className="flex items-center gap-1.5">
        <span
          className={cn(
            "text-caption rounded-full px-2 py-px font-medium whitespace-nowrap",
            ROLE_PILL[operator.role],
          )}
        >
          {OPERATOR_ROLE_LABEL[operator.role]}
        </span>
        {isSelf && (
          <span
            title="You can’t change your own role or status"
            aria-label="Locked: you can’t change your own role or status"
            className="text-muted-foreground flex"
          >
            <OpsIcon name="lock" size={12} strokeWidth={2} />
          </span>
        )}
      </span>
      <span role="cell" className="text-label flex items-center gap-1.5 whitespace-nowrap">
        <span
          aria-hidden="true"
          className={cn("size-1.5 rounded-full", active ? "bg-success" : "bg-muted-foreground")}
        />
        {active ? "Active" : "Disabled"}
      </span>
      <span role="cell" className="flex min-w-0 flex-col gap-0.5">
        <span
          className={cn(
            "text-label truncate",
            persona === null ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {persona === null ? "Not bound" : accountHandleOf(accounts, persona)}
        </span>
        <span
          className={cn(
            "text-caption text-muted-foreground truncate",
            persona !== null && active && "font-mono",
          )}
        >
          {persona === null
            ? "Optional · for posting in groups"
            : active
              ? shortUserId(persona)
              : "No operator powers while disabled"}
        </span>
      </span>
      <span role="cell" className="flex min-w-0 flex-col gap-0.5">
        <span className="text-label truncate">{createdBy}</span>
        <span className="text-caption text-muted-foreground">{shortDate(operator.createdAt)}</span>
      </span>
      <span role="cell" className="flex justify-end">
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="small" iconOnly aria-label={menuLabel}>
              <OpsIcon name="more" size={14} strokeWidth={3} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-55" aria-label={menuLabel}>
            {menuItemsOf(operator, isSelf).map((item) => (
              <DropdownMenuItem
                key={item.kind}
                variant={item.kind === "disable" ? "destructive" : "default"}
                onSelect={() => onPick(item.kind)}
              >
                {item.label}
              </DropdownMenuItem>
            ))}
            {isSelf && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-caption text-muted-foreground font-normal">
                  You can’t change your own role or status.
                </DropdownMenuLabel>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    </div>
  );
}
