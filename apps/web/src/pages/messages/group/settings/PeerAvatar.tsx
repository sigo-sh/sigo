// 群设置里的人像：公开资料到了画头像，没到（或已注销）画同尺寸的占位圆，行高不跳。
import { cn } from "@sigla/uikit";
import type { UserAvatar } from "@sigla/users";

import { PublicUserAvatar } from "@/account";

export function PeerAvatar({
  avatar,
  className,
}: {
  readonly avatar: UserAvatar | undefined;
  readonly className: string;
}) {
  return avatar === undefined ? (
    <span aria-hidden="true" className={cn("bg-fill-2 shrink-0 rounded-full", className)} />
  ) : (
    <PublicUserAvatar avatar={avatar} className={cn("shrink-0", className)} />
  );
}
