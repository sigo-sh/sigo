// 侧栏群行头像（SIGLA-2332，稿 `web-sidebar`）：自动群 = 币种 / outcome 图标 + 官方角标（右下角 info 色对勾），
// 自建群 = 人群图标，上传过群图标的用图标。选哪种由内核 `groupListAvatarOf` 定，这里只渲染。
import { useState } from "react";
import { BarChart3, Check, UsersRound } from "lucide-react";

import type { GroupAvatarLogo, GroupListAvatarView } from "@sigla/social";
import { cn } from "@sigla/uikit";

import { AssetLogo } from "@/platform/asset-branding/AssetLogo";
import {
  currentPerpAssetLogoIdentity,
  currentSpotAssetLogoIdentity,
} from "@/platform/asset-branding/identity";
import { apiBaseUrl } from "@/platform/shell/env";

function identityOf(logo: GroupAvatarLogo | null) {
  if (logo === null) return undefined;
  return logo.kind === "perp"
    ? currentPerpAssetLogoIdentity(logo.coin)
    : currentSpotAssetLogoIdentity(logo.tokenId);
}

export function SidebarGroupAvatar({
  view,
  size,
  badgeSize,
  ringClassName = "ring-background",
}: {
  readonly view: GroupListAvatarView;
  /**
   * 展开行 20 / 窄栏 26 / 邀请行 28（稿上三处尺寸）；虚群整页面板 48（SIGLA-2335 `web-group-first`）；群设置左栏 36 / 资料 56（SIGLA-2333）；
   * ⌘K 群行 22 / 嵌入预览 24·28 / 群目录 36（SIGLA-2319）。
   */
  readonly size: 20 | 22 | 24 | 26 | 28 | 36 | 48 | 56;
  /** 官方角标直径（缺省 20 档 9px、其余 11px；群目录 14px、嵌入预览群头 12px）。 */
  readonly badgeSize?: 11 | 12 | 14;
  /** 角标描边色＝所在面的底色（卡片上用 ring-card）。 */
  readonly ringClassName?: string;
}) {
  const { avatar, official } = view;
  // 群图标读不到（换过 / 删过图标后邀请快照里的旧路径会 404）→ 回落人群图标。
  const [failedIcon, setFailedIcon] = useState<string | null>(null);
  const iconFailed = avatar.kind === "icon" && failedIcon === avatar.iconUrl;
  const face =
    avatar.kind === "icon" && !iconFailed ? (
      <img
        src={new URL(avatar.iconUrl, apiBaseUrl ?? window.location.origin).toString()}
        alt=""
        aria-hidden="true"
        width={size}
        height={size}
        className="rounded-full object-cover"
        style={{ width: size, height: size }}
        onError={() => setFailedIcon(avatar.iconUrl)}
      />
    ) : avatar.kind === "market" ? (
      <AssetLogo
        identity={identityOf(avatar.logo)}
        size={size}
        fallback={
          <span
            className={cn(
              "bg-fill-2 text-foreground absolute inset-0 flex items-center justify-center rounded-full font-semibold",
              size >= 48 ? "text-title" : size === 36 ? "text-body" : "text-caption",
            )}
            data-testid="group-avatar-fallback"
          >
            {[...avatar.label][0]?.toUpperCase() ?? ""}
          </span>
        }
      />
    ) : avatar.kind === "outcome" ? (
      <span
        className="bg-fill text-foreground rounded-control flex items-center justify-center"
        style={{ width: size, height: size }}
      >
        <BarChart3 style={{ width: size / 2, height: size / 2 }} />
      </span>
    ) : (
      <span
        className="bg-fill-2 text-muted-foreground flex items-center justify-center rounded-full"
        style={{ width: size, height: size }}
      >
        <UsersRound
          className={
            size === 20
              ? "size-3"
              : size === 36
                ? "size-4.5"
                : size === 56
                  ? "size-6.5"
                  : "size-3.5"
          }
        />
      </span>
    );
  return (
    <span
      aria-hidden="true"
      className="relative inline-flex shrink-0"
      style={{ width: size, height: size }}
      data-testid="group-avatar"
      data-avatar={iconFailed ? "people" : avatar.kind}
    >
      {face}
      {official && (
        <span
          data-testid="group-avatar-official"
          className={cn(
            "bg-info text-on-fill absolute -right-1 -bottom-1 flex items-center justify-center rounded-full ring-[1.5px]",
            ringClassName,
            badgeSize === undefined && (size === 20 ? "size-[9px]" : "size-[11px]"),
          )}
          style={badgeSize === undefined ? undefined : { width: badgeSize, height: badgeSize }}
        >
          <Check
            className={
              badgeSize === undefined ? (size === 20 ? "size-[6px]" : "size-[7px]") : undefined
            }
            style={
              badgeSize === undefined ? undefined : { width: badgeSize - 5, height: badgeSize - 5 }
            }
            strokeWidth={4}
          />
        </span>
      )}
    </span>
  );
}
