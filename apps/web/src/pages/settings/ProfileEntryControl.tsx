/**
 * Settings → Account 的 Profile / Username 行控件（SIGLA-1921，原 `/users/me`）。
 *
 * 只订阅 `@sigla/users` 包根 hook；点击开 `ProfileDialog`（与公开页 `/users/$userId` 共用）。
 * 态：登出 → 唤起登录框；会话恢复 / 读档中 → 禁用加载态；会话或读档出错 → 行内 Refresh。
 */
import { useState, type JSX } from "react";
import { Trans } from "@lingui/react/macro";
import { ChevronRight } from "lucide-react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { useUserProfile, useUserSession, useUserSessionActions } from "@sigla/users";

import { ProfileDialog, PublicUserAvatar } from "@/account";
import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";

type Kind = "profile" | "username";

export function ProfileEntryControl({ kind }: { readonly kind: Kind }): JSX.Element {
  const snapshot = useUserSession();
  const read = useUserProfile();
  const actions = useUserSessionActions();
  const openLogin = useOpenLoginDialog();
  const [open, setOpen] = useState(false);
  const testId = `settings-${kind}-action`;

  if (
    snapshot.status === "session-error" ||
    (snapshot.sessionPresent && (read.error !== null || read.stale))
  )
    return (
      <Button
        variant="outline"
        size="small"
        data-testid={`${testId}-retry`}
        onClick={() => {
          void (snapshot.sessionPresent ? read.refresh() : actions.retrySession()).catch(
            () => undefined,
          );
        }}
      >
        <Trans>Refresh</Trans>
      </Button>
    );
  if (!snapshot.sessionPresent && snapshot.status !== "restoring")
    return (
      <Button variant="outline" size="small" data-testid={testId} onClick={() => openLogin()}>
        <Trans>Log in</Trans>
      </Button>
    );
  const profile = read.profile;
  const ready = snapshot.sessionPresent && profile !== null && !read.loading;
  const username = profile?.username;
  return (
    <>
      <Button
        variant="ghost"
        size="small"
        disabled={!ready}
        aria-busy={!ready}
        data-testid={testId}
        className={cn("text-muted-foreground gap-2 font-normal")}
        onClick={() => setOpen(true)}
      >
        {kind === "profile" && profile && (
          <PublicUserAvatar avatar={profile.avatar} className="size-5" />
        )}
        <span>
          {!ready ? (
            <Trans>Loading…</Trans>
          ) : kind === "profile" ? (
            profile.displayName || username || <Trans>Not set</Trans>
          ) : username ? (
            `@${username}`
          ) : (
            <Trans>Not set</Trans>
          )}
        </span>
        <ChevronRight className="size-4" aria-hidden="true" />
      </Button>
      {open && profile && snapshot.sessionPresent && (
        <ProfileDialog profile={profile} mode={kind} onClose={() => setOpen(false)} />
      )}
    </>
  );
}
