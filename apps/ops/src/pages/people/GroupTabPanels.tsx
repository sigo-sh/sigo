/**
 * 群详情的 Moderators / Roles 与 Audit 页签（照 `web-ops-group` 稿，SIGLA-2345；ADR-0278 §5、ADR-0282 §4、ADR-0283 §7）。
 * Overrides 页签见 `GroupOverridesTab`（SIGLA-2346）。
 */
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import type { OpsGroupStaffWire } from "../../platform/opsApi";
import { avatarClassOf, initialsOf } from "../../platform/opsAvatar";
import { auditActionOf, auditActorOf, capitalize } from "../../platform/opsGroupAudit";
import { actorNameOf, displayNameOf, handleOf, REASON_LABEL } from "../../platform/opsLabels";
import { opsPaths } from "../../platform/opsRouter";
import { shortDate, stampUtc } from "../../platform/opsTime";
import { OpsLink } from "../../shell/OpsLink";
import type { GroupModel } from "./groupModel";

/** Moderators（自动群 / 官方群：运营任免）· Roles（自建群：只读，Sigla 不接管）。 */
export function GroupPeopleTab({
  model,
  canAppoint,
  canRevoke,
  onAppoint,
  onRevoke,
}: {
  readonly model: GroupModel;
  readonly canAppoint: boolean;
  readonly canRevoke: boolean;
  readonly onAppoint: () => void;
  readonly onRevoke: (staff: OpsGroupStaffWire) => void;
}) {
  const roles = model.kind === "user";
  const rows = roles ? model.staff : model.staff.filter((entry) => entry.role === "moderator");
  const empty =
    model.lifecycle === "virtual"
      ? "A virtual group has no members yet. Moderators can be appointed once people join."
      : roles
        ? "No staff yet."
        : "No moderators yet. Appoint a member to help run this group.";
  return (
    <>
      <div className="flex items-center gap-3">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-label font-semibold">{roles ? "Roles" : "Moderators"}</span>
          <span className="text-caption text-muted-foreground">
            {roles
              ? "Read-only. Sigla doesn’t appoint or remove staff in self-built groups."
              : "Community members you appoint. They can remove and hold messages, time out for up to 7 days and handle this group’s reports."}
          </span>
        </span>
        {!roles && canAppoint && (
          <Button type="button" variant="outline" size="small" onClick={onAppoint}>
            Appoint moderator…
          </Button>
        )}
      </div>
      {rows.length === 0 ? (
        <span className="text-label text-muted-foreground py-6">{empty}</span>
      ) : (
        <div
          role="table"
          aria-label={roles ? "Roles" : "Moderators"}
          className="rounded-container flex shrink-0 flex-col overflow-hidden shadow-[inset_0_0_0_1px_var(--color-hair)]"
        >
          {rows.map((entry) => {
            const handle = handleOf(model.names, entry.userId);
            const by = roles
              ? entry.role === "owner"
                ? "Created the group"
                : `Since ${shortDate(entry.joinedAt)}`
              : entry.appointedBy === null
                ? `Moderator since ${shortDate(entry.joinedAt)}`
                : `Appointed by ${actorNameOf(model.names, entry.appointedBy.operatorId ?? entry.appointedBy.actorId)} · ${shortDate(entry.appointedBy.at)}`;
            return (
              <div
                key={entry.userId}
                role="row"
                className="px-panel-p grid min-h-[52px] grid-cols-[minmax(0,1fr)_120px_minmax(0,1fr)_80px] items-center gap-x-4 py-1.5 shadow-[inset_0_-1px_0_var(--color-hair)] last:shadow-none"
              >
                <span role="cell" className="flex min-w-0 items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "text-caption text-on-fill flex size-7 shrink-0 items-center justify-center rounded-full font-semibold",
                      avatarClassOf(entry.userId),
                    )}
                  >
                    {initialsOf(displayNameOf(model.names, entry.userId))}
                  </span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <OpsLink
                      href={opsPaths.user(entry.userId)}
                      className="text-body truncate font-medium hover:underline"
                    >
                      {displayNameOf(model.names, entry.userId)}
                    </OpsLink>
                    <span className="text-caption text-muted-foreground">{handle}</span>
                  </span>
                </span>
                <span role="cell" className="text-label">
                  {capitalize(entry.role)}
                </span>
                <span role="cell" className="text-label text-muted-foreground truncate">
                  {by}
                </span>
                <span role="cell" className="flex justify-end">
                  {!roles && canRevoke && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="small"
                      aria-label={`Revoke ${handle} as moderator`}
                      onClick={() => onRevoke(entry)}
                    >
                      Revoke
                    </Button>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

const AUDIT_COLS =
  "grid-cols-[96px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1.2fr)_96px]";

/** 群治理审计：When / By（Via）/ Action / Target / Reason（备注）/ Until。保留 1 年。 */
export function GroupAuditTab({ model }: { readonly model: GroupModel }) {
  return (
    <>
      <span className="text-caption text-muted-foreground">
        Every action in this group by staff, operators, AutoMod and auto-hold. Kept for 1 year.
        Removed and held messages keep a snapshot for appeals.
      </span>
      {model.audit.length === 0 ? (
        <span className="text-label text-muted-foreground py-6">
          {model.lifecycle === "virtual"
            ? "Nothing yet. A virtual group has no audit until it’s created."
            : "Nothing yet."}
        </span>
      ) : (
        <div
          role="table"
          aria-label="Group audit"
          className="rounded-container flex shrink-0 flex-col overflow-hidden shadow-[inset_0_0_0_1px_var(--color-hair)]"
        >
          <div
            role="row"
            className={cn(
              "text-caption text-muted-foreground px-panel-p grid min-h-(--row-dense) items-center gap-x-4 shadow-[inset_0_-1px_0_var(--color-hair)]",
              AUDIT_COLS,
            )}
          >
            <span role="columnheader">When</span>
            <span role="columnheader">By</span>
            <span role="columnheader">Action</span>
            <span role="columnheader">Target</span>
            <span role="columnheader">Reason</span>
            <span role="columnheader">Until</span>
          </div>
          {model.audit.map((entry) => {
            const actor = auditActorOf(entry, model.names);
            const operatorAction =
              entry.actorKind === "operator" && entry.action.startsWith("group_");
            const target =
              entry.targetUserId !== null
                ? handleOf(model.names, entry.targetUserId)
                : entry.action.startsWith("group_")
                  ? model.name
                  : "—";
            // 运营的非处置写操作（摘标识、任免、撤销取缔…）只要备注，原因类别列写 —。
            const categorized =
              entry.action === "group_ban" ||
              (entry.action === "group_flag" &&
                entry.change?.kind === "label" &&
                entry.change.on &&
                entry.change.label !== "official") ||
              !operatorAction;
            return (
              <div
                key={entry.auditId}
                role="row"
                className={cn(
                  "px-panel-p grid min-h-[52px] items-center gap-x-4 py-1.5 shadow-[inset_0_-1px_0_var(--color-hair)] last:shadow-none",
                  AUDIT_COLS,
                )}
              >
                <span
                  role="cell"
                  title={stampUtc(entry.createdAt)}
                  className="text-label text-muted-foreground whitespace-nowrap"
                >
                  {shortDate(entry.createdAt)}
                </span>
                <span role="cell" className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-label truncate font-medium">{actor.by}</span>
                  <span className="text-caption text-muted-foreground truncate">{actor.via}</span>
                </span>
                <span role="cell" className="text-label min-w-0 [overflow-wrap:anywhere]">
                  {auditActionOf(entry)}
                </span>
                <span role="cell" className="text-label min-w-0 truncate">
                  {target}
                </span>
                <span role="cell" className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-label">
                    {categorized ? (REASON_LABEL[entry.reason] ?? entry.reason) : "—"}
                  </span>
                  {entry.detail !== null && entry.detail !== "" && (
                    <span className="text-caption text-muted-foreground [overflow-wrap:anywhere]">
                      “{entry.detail}”
                    </span>
                  )}
                </span>
                <span role="cell" className="text-label text-muted-foreground whitespace-nowrap">
                  {entry.expiresAt === null ? "—" : shortDate(entry.expiresAt)}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
