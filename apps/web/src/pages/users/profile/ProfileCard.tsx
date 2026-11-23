// 个人主页左栏资料卡（稿 web-profile，SIGLA-2089）：头像、昵称、@用户名、短地址（仅公开时，可复制）、简介、
// 关注 / 粉丝、加入时间、动作区。
import { useState, type ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { Copy } from "lucide-react";

import { shortenAddress } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import type { PublicUserProfile } from "@sigla/users";

import { PublicUserAvatar } from "@/account";

export function ProfileCard({
  user,
  bio,
  address,
  actions,
}: {
  readonly user: PublicUserProfile;
  readonly bio: string | null;
  /** 仅「公开（或本人）」时有；复制整串地址，展示短地址。 */
  readonly address: string | undefined;
  readonly actions: ReactNode;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const [copied, setCopied] = useState(false);
  return (
    <aside
      data-testid="profile-card"
      className="flex w-[300px] shrink-0 flex-col gap-3.5 self-start lg:sticky lg:top-8"
    >
      <PublicUserAvatar avatar={user.avatar} testId="public-user-avatar" className="size-[88px]" />
      <div className="flex flex-col gap-0.5">
        <span
          data-testid="public-user-name"
          className="text-title max-w-full font-bold break-words"
        >
          {user.displayName ?? user.username}
        </span>
        <span data-testid="public-user-username" className="text-body text-muted-foreground">
          {`@${user.username}`}
        </span>
      </div>
      {address !== undefined && (
        <Button
          type="button"
          variant="ghost"
          aria-label={t`Copy address`}
          data-testid="public-user-address"
          className="bg-fill-2 text-label text-muted-foreground h-6 gap-1.5 self-start rounded-full px-2.5 font-normal tabular-nums"
          onClick={() => {
            void navigator.clipboard
              .writeText(address)
              .then(() => setCopied(true))
              .catch(() => undefined);
          }}
        >
          {copied ? t`Copied` : shortenAddress(address)}
          <Copy className="size-3" aria-hidden="true" />
        </Button>
      )}
      {bio !== null && (
        <p data-testid="public-user-bio" className="text-body break-words whitespace-pre-wrap">
          {bio}
        </p>
      )}
      <div className="text-body text-muted-foreground flex gap-4">
        <Link
          data-testid="public-user-following-list"
          aria-label={`${t`Following`} ${user.followingCount}`}
          to="/$locale/users/$userId/$direction"
          params={{ locale, userId: user.userId, direction: "following" }}
        >
          <b className="text-foreground">{user.followingCount}</b> <Trans>Following</Trans>
        </Link>
        <Link
          data-testid="public-user-followers-list"
          aria-label={`${t`Followers`} ${user.followerCount}`}
          to="/$locale/users/$userId/$direction"
          params={{ locale, userId: user.userId, direction: "followers" }}
        >
          <b className="text-foreground">{user.followerCount}</b> <Trans>Followers</Trans>
        </Link>
      </div>
      <span className={cn("text-label text-muted-foreground")} data-testid="public-user-joined">
        <Trans>
          Joined {i18n.date(new Date(user.joinedAt), { month: "short", year: "numeric" })}
        </Trans>
      </span>
      <div className="mt-1">{actions}</div>
    </aside>
  );
}
