// 个人主页资料卡的动作区（SIGLA-2089）：本人 = 编辑资料 + 分享；他人 = 关注 + 私信（能发才出，SIGLA-2134）+ 问 Bot + 更多。
// 访客可浏览；点关注 / 问 Bot 先登录，登录后自动完成原动作（关注意图在会话与关注状态到齐后执行一次）。
import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import type { Address } from "@sigla/shared-kernel";
import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import { submitToast } from "@sigla/uikit/ui/submit-toast";
import {
  useUserFlowScopeKey,
  useUserFollowing,
  useUserProfile,
  useUserSession,
  useUserSessionActions,
} from "@sigla/users";
import { isSupersededUserSessionError } from "@sigla/users/shell";

import { ProfileDialog } from "@/account";
import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";
import { useResumeAfterLogin } from "@/platform/auth/useResumeAfterLogin";

import { AskBotAboutTrader } from "./AskBotAboutTrader";
import { MessageUserButton } from "./MessageUserButton";
import { ProfileMoreMenu } from "./ProfileMoreMenu";
import { usePublicUserSharing } from "./usePublicUserSharing";

interface Props {
  readonly userId: string;
  readonly username: string;
  readonly apiOrigin: string | null;
  /** 对方公开了交易表现时才有；本人主页恒不出「问 Bot」。 */
  readonly address: Address | undefined;
}

export function ProfileActions(props: Props) {
  const scopeKey = useUserFlowScopeKey();
  return <Actions key={scopeKey} {...props} />;
}

const BUTTON_ROW = "flex gap-2";

function Actions({ userId, username, apiOrigin, address }: Props) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const snapshot = useUserSession();
  const read = useUserProfile();
  const actions = useUserSessionActions();
  const openLogin = useOpenLoginDialog();
  const [dialog, setDialog] = useState<"username" | null>(null);
  const sharing = usePublicUserSharing(userId);
  const named = read.profile?.username != null && !read.stale && read.error === null;
  const following = useUserFollowing(apiOrigin, userId, named);
  const isFollowing = following.query.data?.isFollowing;

  const runFollow = () =>
    void submitToast({
      loading: t`Updating follow status…`,
      run: isFollowing ? following.unfollow : following.follow,
      resolve: () => ({
        tone: "success",
        message: isFollowing ? t`Unfollowed` : t`Following`,
      }),
      resolveError: (error) =>
        isSupersededUserSessionError(error)
          ? null
          : t`Couldn’t confirm this change. Refresh the status or try again.`,
    });

  // 访客点「关注」→ 登录 →（会话、资料、关注状态到齐）→ 补执行一次；已在关注则不反向取关。
  const resumeFollow = useResumeAfterLogin(named && following.query.data !== undefined, () => {
    if (isFollowing === false) runFollow();
  });

  const askBot =
    address === undefined ? null : (
      <AskBotAboutTrader userId={userId} username={username} address={address} />
    );

  if (
    snapshot.status === "restoring" ||
    snapshot.status === "authorizing" ||
    (snapshot.sessionPresent && read.loading)
  )
    return (
      <p role="status" className="text-label text-muted-foreground">
        <Trans>Loading follow status…</Trans>
      </p>
    );
  if (snapshot.status === "session-error" || snapshot.status === "unavailable")
    return (
      <div role="alert" data-testid="public-user-session-error" className="flex flex-col gap-2">
        <Trans>Couldn’t verify your profile. Refresh to try again.</Trans>
        <Button
          variant="secondary"
          onClick={() => {
            void actions.retrySession().catch(() => undefined);
          }}
        >
          <Trans>Refresh</Trans>
        </Button>
      </div>
    );
  if (!snapshot.sessionPresent)
    return (
      <div className="flex flex-col gap-2">
        {(snapshot.signedOutReason === "invalid" || snapshot.signedOutReason === "expired") && (
          <p role="alert" data-testid="public-user-session-expired" className="text-label">
            <Trans>Your session expired. Log in again to follow users.</Trans>
          </p>
        )}
        {snapshot.signedOutReason === "compromised" && (
          <p role="alert" data-testid="public-user-session-compromised" className="text-label">
            <Trans>Logged out to keep your account safe. Log in again to follow users.</Trans>
          </p>
        )}
        <div className={BUTTON_ROW}>
          <Button
            className="flex-1"
            data-testid="public-user-follow-entry"
            onClick={() => openLogin(resumeFollow.arm)}
          >
            <Trans>Follow</Trans>
          </Button>
          {askBot}
          <ProfileMoreMenu
            userId={userId}
            username={username}
            apiOrigin={apiOrigin}
            canBlock={false}
          />
        </div>
      </div>
    );
  if (snapshot.apiOrigin !== apiOrigin || read.error !== null || read.stale || !read.profile)
    return (
      <div role="alert" className="flex flex-col gap-2" data-testid="public-user-identity-error">
        <Trans>Couldn’t verify your profile. Refresh to try again.</Trans>
        <Button
          variant="secondary"
          onClick={() => {
            void read.refresh();
          }}
        >
          <Trans>Refresh</Trans>
        </Button>
      </div>
    );

  const self = snapshot.userId === userId;
  if (self)
    return (
      <div className={BUTTON_ROW}>
        <Button asChild variant="secondary" className="flex-1" data-testid="public-user-edit">
          <Link to="/$locale/settings/$section" params={{ locale, section: "account" }}>
            <Trans>Edit profile</Trans>
          </Link>
        </Button>
        <Button
          variant="secondary"
          data-testid="public-user-share"
          disabled={sharing.pending}
          onClick={() => {
            void sharing.share();
          }}
        >
          <Trans>Share</Trans>
        </Button>
        {sharing.feedback !== null && (
          <span
            data-testid="public-user-share-feedback"
            role={sharing.feedback === "failed" ? "alert" : "status"}
            className="sr-only"
          >
            {sharing.feedback === "copied"
              ? t`Link copied.`
              : t`Couldn’t share this link. Try again.`}
          </span>
        )}
      </div>
    );
  if (!named)
    return (
      <div className="flex flex-col gap-2">
        <Button
          variant="secondary"
          data-testid="public-user-setup-username"
          onClick={() => setDialog("username")}
        >
          <Trans>Set Up Username</Trans>
        </Button>
        {dialog && (
          <ProfileDialog profile={read.profile} mode={dialog} onClose={() => setDialog(null)} />
        )}
      </div>
    );
  if (following.query.isError)
    return (
      <div role="alert" data-testid="public-user-follow-read-error" className="flex flex-col gap-2">
        <Trans>Couldn’t read follow status. Refresh to try again.</Trans>
        <Button
          onClick={() => {
            void following.refresh().catch(() => undefined);
          }}
        >
          <Trans>Refresh</Trans>
        </Button>
      </div>
    );
  if (isFollowing === undefined)
    return (
      <p role="status" className="text-label text-muted-foreground">
        <Trans>Loading follow status…</Trans>
      </p>
    );
  return (
    <div className="flex flex-col gap-2">
      <div className={BUTTON_ROW}>
        <Button
          className="flex-1"
          data-testid="public-user-follow"
          variant={isFollowing ? "secondary" : "secondary"}
          loading={following.pending}
          onClick={runFollow}
        >
          {isFollowing ? <Trans>Following</Trans> : <Trans>Follow</Trans>}
        </Button>
        <MessageUserButton userId={userId} />
        {askBot}
        <ProfileMoreMenu userId={userId} username={username} apiOrigin={apiOrigin} canBlock />
      </div>
      {following.error !== null && (
        <Alert data-testid="public-user-follow-error">
          <AlertDescription>
            <Trans>
              Couldn’t confirm this change. Refresh the status or try again. A request already
              accepted by the server may still complete.
            </Trans>
            <Button
              variant="outline"
              data-testid="public-user-follow-check"
              onClick={() => {
                void following.refresh().catch(() => undefined);
              }}
            >
              <Trans>Refresh</Trans>
            </Button>
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
