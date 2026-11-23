import { useState } from "react";

import { cn } from "@sigla/uikit";
import type { UserAvatar } from "@sigla/users";

const DEFAULT_AVATAR_SRC = "/avatars/default.png";

/** 公开头像：上传图加载失败时回落默认头像（失败的 URL 记下来，换了新图自动重试）。 */
export function PublicUserAvatar({
  avatar,
  testId,
  className,
}: {
  avatar: UserAvatar;
  testId?: string;
  className?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const uploadUrl = avatar.kind === "upload" && avatar.url !== failedUrl ? avatar.url : null;
  return (
    <img
      data-testid={testId}
      src={uploadUrl ?? DEFAULT_AVATAR_SRC}
      alt=""
      className={cn("size-16 shrink-0 rounded-full object-cover", className)}
      onError={uploadUrl === null ? undefined : () => setFailedUrl(uploadUrl)}
    />
  );
}
