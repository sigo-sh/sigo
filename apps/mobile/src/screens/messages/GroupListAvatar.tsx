// Chats 列表群行头像（SIGLA-2332，稿 `mobile-bot`）：自动群 = 币种 / outcome 图标 + 官方角标（右下 info 色对勾），
// 自建群 = 人群图标，上传过群图标的用图标。选哪种由内核 `groupListAvatarOf` 定，这里只渲染。
import { useState } from "react";
import { View } from "react-native";
import { Image } from "expo-image";

import type { GroupAvatarLogo, GroupListAvatarView } from "@sigla/social";

import { platformRuntime } from "../../boot/platformRuntime";
import { siglaApiOrigin } from "../../platform/api/siglaOrigins";
import {
  currentPerpAssetLogoIdentity,
  currentSpotAssetLogoIdentity,
} from "../../platform/asset-branding/identity";
import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Coin, Icon } from "../../ui";

function identityOf(logo: GroupAvatarLogo | null) {
  if (logo === null) return undefined;
  return logo.kind === "perp"
    ? currentPerpAssetLogoIdentity(logo.coin)
    : currentSpotAssetLogoIdentity(logo.tokenId);
}

/** 人群图标随头像档（稿：52 → 24、72 → 34、88 → 40，搜索行 32 → 18、目录 40 → 20，其余 22）。 */
const PEOPLE_ICON_SIZE = {
  28: 15,
  32: 18,
  36: 18,
  40: 20,
  44: 22,
  52: 24,
  56: 22,
  72: 34,
  88: 40,
} as const;

/** outcome 图表方块的图标与圆角（SIGLA-2319：群卡 36 → 18 / 10、虚群行 28 → 15、目录 40 → 20）。 */
const OUTCOME_ICON_SIZE = PEOPLE_ICON_SIZE;

/** 官方角标（底托直径 / 对勾字号）：小头像档照稿收小，其余沿用 22 / 18。 */
const BADGE = {
  28: [15, 12],
  32: [16, 14],
  36: [17, 14],
  40: [18, 16],
} as const satisfies Partial<Record<number, readonly [number, number]>>;

/** 群图标读路径相对 API origin（SIGLA-2329）。 */
function iconUri(path: string): string {
  const origin = platformRuntime.api.getBaseUrl() ?? siglaApiOrigin();
  return `${origin.replace(/\/$/, "")}${path}`;
}

export function GroupListAvatar({
  view,
  size,
  badgeSurface = "background",
  testID,
}: {
  readonly view: GroupListAvatarView;
  /**
   * 群行 52 / 邀请行 44（稿上两处尺寸）；虚群整页面板 56（SIGLA-2335 `mobile-group-first`）；
   * 群设置首页 72 / 资料页 88（SIGLA-2334 `mobile-group-settings*`）；
   * 群卡 36 / 虚群行 28 / 搜索行 32 / 群目录 40（SIGLA-2319）。
   */
  readonly size: 28 | 32 | 36 | 40 | 44 | 52 | 56 | 72 | 88;
  /** 角标底托色＝所在面的底色（卡片上用 card）。 */
  readonly badgeSurface?: "background" | "card";
  readonly testID?: string;
}) {
  const colors = useThemeColors();
  const { avatar, official } = view;
  // 群图标读不到（换过 / 删过图标后邀请快照里的旧路径会 404）→ 回落人群图标。
  const [failedIcon, setFailedIcon] = useState<string | null>(null);
  const iconFailed = avatar.kind === "icon" && failedIcon === avatar.iconUrl;
  const badge: readonly [number, number] =
    size in BADGE ? BADGE[size as keyof typeof BADGE] : [22, 18];
  return (
    <View
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="relative shrink-0"
      style={{ width: size, height: size }}
    >
      {avatar.kind === "icon" && !iconFailed ? (
        <Image
          source={{ uri: iconUri(avatar.iconUrl) }}
          style={{ width: size, height: size, borderRadius: size }}
          contentFit="cover"
          cachePolicy="memory-disk"
          recyclingKey={avatar.iconUrl}
          onError={() => setFailedIcon(avatar.iconUrl)}
        />
      ) : avatar.kind === "market" ? (
        <Coin sym={avatar.label} size={size} identity={identityOf(avatar.logo)} />
      ) : avatar.kind === "outcome" ? (
        <View
          className="items-center justify-center rounded-lg bg-fill"
          style={{ width: size, height: size }}
        >
          <Icon
            name="stats-chart-outline"
            size={OUTCOME_ICON_SIZE[size]}
            color={colors.foreground}
          />
        </View>
      ) : (
        <View
          className="items-center justify-center rounded-full bg-fill-2"
          style={{ width: size, height: size }}
        >
          <Icon name="people-outline" size={PEOPLE_ICON_SIZE[size]} color={colors.text3} />
        </View>
      )}
      {official && (
        <View
          testID={testID === undefined ? undefined : `${testID}-official`}
          className={`absolute -right-[3px] -bottom-[3px] items-center justify-center rounded-full ${badgeSurface === "card" ? "bg-card" : "bg-background"}`}
          style={{ width: badge[0], height: badge[0] }}
        >
          <Icon name="checkmark-circle" size={badge[1]} color={colors.info} />
        </View>
      )}
    </View>
  );
}
