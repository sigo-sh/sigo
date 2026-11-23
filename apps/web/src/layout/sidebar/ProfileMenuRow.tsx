import { Trans } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { UserRound } from "lucide-react";

import { FlatButton } from "@sigla/uikit/ui/flat";
import { useUserProfile, useUserSession } from "@sigla/users";

import { isTestnet } from "@/platform/shell/env";

/**
 * 账户菜单首行 Profile（SIGLA-2089）：显示 `@用户名`，进「我的主页」。
 * 公开资料只在 testnet 可用（同 `PublicUserPage`）；没有已命名的会话身份时不出现，由 Settings 里的资料行引导起名。
 */
export function ProfileMenuRow() {
  const { locale } = useParams({ from: "/$locale" });
  const snapshot = useUserSession();
  const { profile, stale, error } = useUserProfile();
  if (!isTestnet || !snapshot.sessionPresent || snapshot.userId === null) return null;
  const username = stale || error !== null ? null : (profile?.username ?? null);
  return (
    <FlatButton
      asChild
      variant="ghost"
      size="small"
      className="h-8 w-full justify-start gap-2 px-2"
    >
      <Link
        to="/$locale/users/$userId"
        params={{ locale, userId: snapshot.userId }}
        data-testid="account-menu-profile"
      >
        <UserRound className="size-3.5" />
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <Trans>Profile</Trans>
          {username !== null && (
            <span className="text-muted-foreground text-label truncate">{`@${username}`}</span>
          )}
        </span>
      </Link>
    </FlatButton>
  );
}
