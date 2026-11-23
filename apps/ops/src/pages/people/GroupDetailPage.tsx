/**
 * 群详情（照 `web-ops-group` 稿，SIGLA-2345；ADR-0278 §2 §5、ADR-0280 §4 §5、ADR-0282 §4 §7、ADR-0283 §5 §7）：
 * 左 = 页签（Overview / Overrides / Moderators 或 Roles / Audit），右 = 动作（Labels 挂摘、取缔 / 撤销取缔）。
 * 官方标识与 scam / impersonation 互斥（冲突按钮禁用）；取缔只对自建群；deleted 是只读墓碑；
 * 虚群上的动作先落地（服务端按群键落地后跳到真实群）。处置类（挂 scam / impersonation、取缔）选原因类别，其余只要备注。
 */
import { useState } from "react";

import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { toast } from "@sigla/uikit/ui/sonner";

import {
  opsErrorCode,
  type OpsGroupLabel,
  type OpsLabelInput,
  type OpsMeWire,
} from "../../platform/opsApi";
import { LABEL_NAME } from "../../platform/opsGroupAudit";
import { navigateOps, opsPaths } from "../../platform/opsRouter";
import { OpsActionDialog } from "../../shell/OpsActionDialog";
import { OpsEmpty } from "../../shell/OpsEmpty";
import { OpsIcon } from "../../shell/OpsIcon";
import { OpsPageFrame } from "../../shell/OpsPageFrame";
import { OpsTab, OpsTabs } from "../../shell/OpsTabs";
import { GroupActionsAside } from "./GroupActionsAside";
import { dialogCopy, type GroupDialog } from "./groupDialogCopy";
import {
  groupModelOf,
  groupTabsOf,
  virtualGroupModelOf,
  type GroupModel,
  type GroupTab,
} from "./groupModel";
import { GroupOverridesTab } from "./GroupOverridesTab";
import { GroupOverview } from "./GroupOverview";
import { GroupAuditTab, GroupPeopleTab } from "./GroupTabPanels";
import {
  useGroupActions,
  useGroupDetail,
  useVirtualGroup,
  useVirtualGroupLabel,
} from "./usePeople";

const BACK = { href: "/groups", label: "Back to groups" } as const;

export function GroupDetailPage({
  self,
  groupId,
}: {
  readonly self: OpsMeWire;
  readonly groupId: string;
}) {
  const detail = useGroupDetail(groupId);
  if (detail.isPending) return <DetailSkeleton self={self} />;
  if (detail.isError)
    return (
      <OpsPageFrame operator={self} title="Group" back={BACK}>
        <OpsEmpty
          icon={<OpsIcon name="groups" size={20} />}
          title="Couldn’t load this group"
          body={opsErrorCode(detail.error)}
        />
      </OpsPageFrame>
    );
  return <GroupDetailView self={self} model={groupModelOf(detail.data)} />;
}

export function VirtualGroupPage({
  self,
  groupKey,
}: {
  readonly self: OpsMeWire;
  readonly groupKey: string;
}) {
  const virtual = useVirtualGroup(groupKey);
  if (virtual.isPending) return <DetailSkeleton self={self} />;
  // 群键已落地：直接按真实群显示（直链 / 虚群动作落地后都会走到这里）。
  if (!virtual.isError && virtual.data.groupId !== null)
    return <GroupDetailPage self={self} groupId={virtual.data.groupId} />;
  if (virtual.isError || virtual.data.virtual === null)
    return (
      <OpsPageFrame operator={self} title="Group" back={BACK}>
        <OpsEmpty
          icon={<OpsIcon name="groups" size={20} />}
          title="Couldn’t load this group"
          body={virtual.isError ? opsErrorCode(virtual.error) : groupKey}
        />
      </OpsPageFrame>
    );
  return <GroupDetailView self={self} model={virtualGroupModelOf(virtual.data.virtual)} />;
}

function DetailSkeleton({ self }: { readonly self: OpsMeWire }) {
  return (
    <OpsPageFrame operator={self} title="Group" back={BACK}>
      <div className="px-page-x flex flex-col gap-4 py-4">
        <Skeleton className="rounded-container h-16 w-full" />
        <Skeleton className="rounded-container h-24 w-full" />
        <Skeleton className="rounded-container h-64 w-full" />
      </div>
    </OpsPageFrame>
  );
}

const BANNER: Partial<Record<OpsGroupLabel, string>> = {
  scam: "Sigla flagged this group as a possible scam. Don’t send funds or share recovery phrases, private keys or signatures.",
  impersonation:
    "Sigla flagged this group for pretending to be an official group or another team. Don’t trust its links or DMs.",
};

function GroupDetailView({
  self,
  model,
}: {
  readonly self: OpsMeWire;
  readonly model: GroupModel;
}) {
  const tabs = groupTabsOf(model);
  const [tabKey, setTab] = useState<GroupTab>("overview");
  const tab = tabs.some((entry) => entry.key === tabKey) ? tabKey : "overview";
  const [dialog, setDialog] = useState<GroupDialog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const actions = useGroupActions(model.groupId ?? "");
  const virtualLabel = useVirtualGroupLabel(model.groupKey ?? "");

  const virtual = model.lifecycle === "virtual";
  const deleted = model.lifecycle === "deleted";
  const archived = model.lifecycle === "archived";
  const canWrite = !deleted;
  // 已删除的墓碑没有群页可警示：只留身份与审计。
  const warned = deleted ? undefined : model.labels.find((label) => BANNER[label] !== undefined);
  const subtitle = virtual
    ? `${model.groupKey ?? ""} · not created yet`
    : `${model.groupKey === null ? "" : `${model.groupKey} · `}${model.groupId ?? ""}`;
  const target = `${model.name}${model.groupKey === null ? "" : ` · ${model.groupKey}`}`;
  const createFoot = virtual ? " This creates the group first." : "";
  const ownerFoot =
    model.kind === "user"
      ? "The owner gets a notice with the reason and can appeal within 7 days."
      : "Logged to the group audit under your name.";
  const moderatorCount = model.staff.filter((entry) => entry.role === "moderator").length;

  const close = () => {
    setDialog(null);
    setError(null);
  };
  const fail = (cause: unknown) => {
    const code = opsErrorCode(cause);
    setError(
      code === "MEMBER_NOT_FOUND"
        ? "No member with that username or user ID in this group."
        : code === "FLAG_CONFLICT"
          ? "That label conflicts with one already on. Remove it first."
          : `Couldn’t save (${code}).`,
    );
  };
  const done = (message: string) => {
    toast.success(message);
    close();
  };

  const applyLabel = (input: OpsLabelInput, message: string) => {
    if (virtual) {
      virtualLabel.mutate(input, {
        onSuccess: ({ groupId }) => {
          done(message);
          navigateOps(opsPaths.group(groupId));
        },
        onError: fail,
      });
      return;
    }
    actions.label.mutate(input, {
      onSuccess: () => done(message),
      onError: fail,
    });
  };

  const copy = dialogCopy(dialog, { model, target, createFoot, ownerFoot });
  const pending =
    actions.label.isPending ||
    actions.takeDown.isPending ||
    actions.undoTakedown.isPending ||
    actions.moderator.isPending ||
    virtualLabel.isPending;

  return (
    <OpsPageFrame operator={self} title={model.name} subtitle={subtitle} back={BACK}>
      {warned !== undefined && (
        <div
          role="note"
          className="text-label rounded-container mx-page-x bg-destructive/8 mb-3 flex shrink-0 items-center gap-2 px-3 py-2 shadow-[inset_0_0_0_1px_color-mix(in_oklch,var(--color-destructive)_24%,transparent)]"
        >
          <OpsIcon name="warning" size={14} strokeWidth={2} className="text-destructive shrink-0" />
          <span>{BANNER[warned]}</span>
        </div>
      )}
      <div className="border-hair flex min-h-0 flex-1 border-t">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="px-page-x shrink-0 pt-3">
            <OpsTabs label="Group" value={tab} onValueChange={setTab}>
              {tabs.map((entry) => {
                const count =
                  entry.key === "overrides" && !virtual
                    ? String(model.overriddenFields)
                    : entry.key === "moderators" && !virtual
                      ? String(model.kind === "user" ? model.staff.length : moderatorCount)
                      : "";
                return (
                  <OpsTab key={entry.key} value={entry.key}>
                    {entry.label}
                    {count !== "" && (
                      <span className="text-caption text-muted-foreground font-mono">{count}</span>
                    )}
                  </OpsTab>
                );
              })}
            </OpsTabs>
          </div>
          <div
            data-thin-scroll
            className="px-page-x flex min-h-0 flex-1 flex-col gap-(--section-gap) overflow-y-auto pt-4 pb-8"
          >
            {tab === "overview" && <GroupOverview model={model} />}
            {tab === "overrides" && <GroupOverridesTab model={model} canWrite={canWrite} />}
            {tab === "moderators" && (
              <GroupPeopleTab
                model={model}
                canAppoint={canWrite && !virtual && !archived}
                canRevoke={canWrite && !archived}
                onAppoint={() => setDialog({ kind: "appoint" })}
                onRevoke={(staff) => setDialog({ kind: "revoke", staff })}
              />
            )}
            {tab === "audit" && <GroupAuditTab model={model} />}
          </div>
        </div>

        <GroupActionsAside model={model} onAction={setDialog} />
      </div>

      {copy !== null && dialog !== null && (
        <OpsActionDialog
          copy={copy}
          pending={pending}
          error={error}
          onCancel={close}
          onConfirm={(input) => {
            setError(null);
            switch (dialog.kind) {
              case "add_label":
                applyLabel(
                  {
                    label: dialog.label,
                    on: true,
                    note: input.note,
                    ...(input.reason === null ? {} : { reason: input.reason }),
                  },
                  `${LABEL_NAME[dialog.label]} label added.`,
                );
                return;
              case "remove_label":
                applyLabel({ label: dialog.label, on: false, note: input.note }, "Label removed.");
                return;
              case "takedown":
                actions.takeDown.mutate(
                  { reason: input.reason ?? "other", note: input.note },
                  { onSuccess: () => done("Group taken down."), onError: fail },
                );
                return;
              case "undo_takedown":
                actions.undoTakedown.mutate(input.note, {
                  onSuccess: () => done("Takedown undone."),
                  onError: fail,
                });
                return;
              case "appoint":
                actions.moderator.mutate(
                  { user: input.member, role: "moderator", note: input.note },
                  {
                    onSuccess: () => done("Moderator appointed."),
                    onError: fail,
                  },
                );
                return;
              case "revoke":
                actions.moderator.mutate(
                  {
                    user: dialog.staff.userId,
                    role: "member",
                    note: input.note,
                  },
                  {
                    onSuccess: () => done("Moderator removed."),
                    onError: fail,
                  },
                );
                return;
            }
          }}
        />
      )}
    </OpsPageFrame>
  );
}
