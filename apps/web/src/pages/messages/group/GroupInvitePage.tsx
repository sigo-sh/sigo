// 私密群邀请链接落地页（ADR-0278 §7，SIGLA-2307）：非成员也能看群名 / 人数 / 是否要审批；
// 已失效的链接照常显示群名与原因（分享出去的链接不额外泄露）。加入后直接进群页；
// 开了审批时提示「已提交申请，等待管理员批准」。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";
import { UsersRound } from "lucide-react";

import { useDmSession, useGroupInviteLink } from "@sigla/social";
import { Button } from "@sigla/uikit/ui/button";

import { ConversationTemplate } from "@/layout/templates/ConversationTemplate";
import { GroupGatePanel } from "@/pages/messages/group/GroupGatePanel";
import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";

export function GroupInvitePage() {
  const { t } = useLingui();
  const { token } = useParams({ from: "/$locale/groups_/invite/$token" });
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const session = useDmSession();
  const openLogin = useOpenLoginDialog();
  const invite = useGroupInviteLink(token);
  const [error, setError] = useState<string | null>(null);
  const [requested, setRequested] = useState(false);

  const join = () => {
    if (session === null) {
      openLogin();
      return;
    }
    void invite.join().then((result) => {
      if (result === null) {
        setError(t`Couldn’t join this group. The link may have expired.`);
        return;
      }
      if (result.status === "requested") {
        setRequested(true);
        return;
      }
      const groupId = invite.preview?.groupId;
      if (groupId !== undefined)
        void navigate({ to: "/$locale/groups/$groupId", params: { locale, groupId } });
    });
  };

  const preview = invite.preview;
  return (
    <ConversationTemplate
      data-testid="group-invite-page"
      title={<span data-testid="group-invite-title">{preview?.name ?? t`Group invite`}</span>}
    >
      {invite.isLoading ? (
        <GroupGatePanel testId="group-invite-loading" message={t`Loading…`} />
      ) : preview === null ? (
        <GroupGatePanel
          testId="group-invite-not-found"
          message={t`This invite link isn’t valid.`}
        />
      ) : !preview.valid ? (
        <GroupGatePanel
          testId="group-invite-invalid"
          message={
            preview.error === "INVITE_EXPIRED"
              ? t`This invite link has expired.`
              : preview.error === "INVITE_REVOKED"
                ? t`This invite link was revoked.`
                : preview.error === "INVITE_EXHAUSTED"
                  ? t`This invite link has been used up.`
                  : t`This invite link isn’t valid.`
          }
        />
      ) : requested ? (
        <GroupGatePanel
          testId="group-invite-requested"
          message={t`Request sent. A moderator will review it.`}
        />
      ) : (
        <div className="mx-auto flex w-full max-w-[420px] flex-col items-center gap-4 px-4 py-16">
          <div className="bg-fill-2 text-muted-foreground flex size-16 items-center justify-center rounded-full">
            <UsersRound className="size-7" aria-hidden="true" />
          </div>
          <h1 className="text-title font-semibold" data-testid="group-invite-name">
            {preview.name}
          </h1>
          <p className="text-muted-foreground text-body">
            {t`You’re invited to join this private group.`}
          </p>
          {error !== null && <p className="text-destructive text-caption">{error}</p>}
          <Button type="button" variant="primary" data-testid="group-invite-join" onClick={join}>
            {preview.approvalRequired ? t`Request to join` : t`Join group`}
          </Button>
        </div>
      )}
    </ConversationTemplate>
  );
}
