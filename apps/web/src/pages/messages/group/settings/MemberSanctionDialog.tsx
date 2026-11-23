// 成员处置确认（照 `web-group-settings-confirm` 稿 mute / kick / ban）：禁言 = 时长 5 档（28 天仅 admin+）+ 原因；
// 移出 / 封禁 = 原因。Members 的 ⋯ 菜单与 Reports 的举报卡共用。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type {
  GroupActionError,
  GroupMemberModerationAction,
  GroupRole,
  ReportReason,
} from "@sigla/social";
import { groupMuteDurationsOf } from "@sigla/social/shell";
import { toast } from "@sigla/uikit/ui/sonner";

import { DurationChoices, GroupSettingsConfirm, ReasonChoices } from "./GroupSettingsConfirm";

export interface MemberSanction {
  /** 解除禁言不进确认弹窗（成员菜单直接调），这里只有要选原因的三种。 */
  readonly action: Exclude<GroupMemberModerationAction, "unmute">;
  readonly userId: string;
  /** `@sam_o`；没有用户名时退回显示名。 */
  readonly handle: string;
  readonly reason: ReportReason;
}

export function MemberSanctionDialog({
  sanction,
  actorRole,
  privateGroup,
  onClose,
  onSubmit,
  onDone,
}: {
  readonly sanction: MemberSanction | null;
  readonly actorRole: GroupRole;
  readonly privateGroup: boolean;
  readonly onClose: () => void;
  readonly onSubmit: (
    sanction: MemberSanction,
    options: { readonly reason: ReportReason; readonly durationSeconds?: number },
  ) => Promise<GroupActionError | null>;
  /** 处置成功（举报卡据此把对应举报一起结案）。 */
  readonly onDone?: (sanction: MemberSanction) => void;
}) {
  // 换目标 / 换动作就重置选择（时长默认 1 天，原因默认带入举报原因）。
  return sanction === null ? null : (
    <SanctionConfirm
      key={`${sanction.action}:${sanction.userId}`}
      sanction={sanction}
      actorRole={actorRole}
      privateGroup={privateGroup}
      onClose={onClose}
      onSubmit={onSubmit}
      onDone={onDone}
    />
  );
}

function SanctionConfirm({
  sanction,
  actorRole,
  privateGroup,
  onClose,
  onSubmit,
  onDone,
}: {
  readonly sanction: MemberSanction;
  readonly actorRole: GroupRole;
  readonly privateGroup: boolean;
  readonly onClose: () => void;
  readonly onSubmit: (
    sanction: MemberSanction,
    options: { readonly reason: ReportReason; readonly durationSeconds?: number },
  ) => Promise<GroupActionError | null>;
  readonly onDone: ((sanction: MemberSanction) => void) | undefined;
}) {
  const { t, i18n } = useLingui();
  const durations = groupMuteDurationsOf(actorRole);
  const [duration, setDuration] = useState(86_400);
  const [reason, setReason] = useState<ReportReason>(sanction.reason);
  const [pending, setPending] = useState(false);
  const handle = sanction.handle;
  const copy =
    sanction.action === "mute"
      ? {
          title: i18n._(msg({ message: `Mute ${ph({ handle })}` })),
          body: t`They can still read the group but can’t post or react until the mute ends. They’ll see the reason and can appeal.`,
          confirm: t`Mute`,
        }
      : sanction.action === "kick"
        ? {
            title: i18n._(msg({ message: `Remove ${ph({ handle })} from the group?` })),
            body: privateGroup
              ? t`They leave the group now. They can rejoin later with a new invite link.`
              : t`They leave the group now. They can join again later.`,
            confirm: t`Remove`,
          }
        : {
            title: i18n._(msg({ message: `Ban ${ph({ handle })}?` })),
            body: t`They’re removed and can’t rejoin or open this group. They’ll see the reason and can appeal. You can unban them in Members.`,
            confirm: t`Ban`,
          };
  const submit = async () => {
    setPending(true);
    const error = await onSubmit(sanction, {
      reason,
      ...(sanction.action === "mute" ? { durationSeconds: duration } : {}),
    });
    setPending(false);
    if (error !== null) {
      toast.error(
        error === "FORBIDDEN"
          ? t`You can’t do that to this member.`
          : t`Couldn’t do that. Try again.`,
      );
      return;
    }
    toast.success(
      sanction.action === "mute"
        ? i18n._(msg({ message: `${ph({ handle })} is muted.` }))
        : sanction.action === "kick"
          ? i18n._(msg({ message: `${ph({ handle })} was removed.` }))
          : i18n._(msg({ message: `${ph({ handle })} is banned.` })),
    );
    onDone?.(sanction);
    onClose();
  };
  return (
    <GroupSettingsConfirm
      open
      testId={`group-settings-${sanction.action}`}
      title={copy.title}
      body={copy.body}
      confirmLabel={copy.confirm}
      variant={sanction.action === "mute" ? "primary" : "destructive"}
      pending={pending}
      onOpenChange={(next) => !next && onClose()}
      onConfirm={() => void submit()}
    >
      {sanction.action === "mute" && (
        <DurationChoices
          options={durations}
          value={duration}
          capNote={actorRole === "moderator" ? t`Moderators can mute for up to 7 days.` : null}
          onChange={setDuration}
        />
      )}
      <ReasonChoices value={reason} onChange={setReason} />
    </GroupSettingsConfirm>
  );
}
