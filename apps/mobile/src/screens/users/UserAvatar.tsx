// 公开头像渲染件（SIGLA-1633 / SIGLA-1935）：上传头像走 server 下发的 URL，预设 / 加载失败回落内置默认图。
// 本人头像（调用方传 `address`）没上传时回落该地址的 Blockie，与抽屉身份区、账户 sheet 同一形象；
// 别人的头像不传地址（公开接口不含钱包地址，ADR-0189），仍走默认图。
// 图片只走 expo-image（ADR-0123），每个渲染点显式给 `cachePolicy="memory-disk"`（默认只有磁盘层）。
// 头像是装饰性内容：可访问名归外层 Pressable / 文本列，这里整棵子树从读屏树里摘掉。
import { useState } from "react";
import { View } from "react-native";
import { Image } from "expo-image";

import type { UserAvatar as UserAvatarValue } from "@sigla/users";

import { Blockie } from "../../ui";
import { DEFAULT_AVATAR_SOURCE } from "./avatarAssets";

interface UserAvatarProps {
  /** 服务端下发的头像联合；上传图加载失败时回退默认头像。 */
  readonly avatar: UserAvatarValue;
  /** 直径（px），默认 40，与账户 chip 同档。 */
  readonly size?: number;
  readonly testID?: string;
  /** 仅本人头像传：没有可用上传图时回落该地址的 Blockie，而非默认图。 */
  readonly address?: string;
}

export function UserAvatar({ avatar, size = 40, testID, address }: UserAvatarProps) {
  // 记下加载失败的 URL：换了新图自动重试，不需要 effect 重置。
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const uploadUrl = avatar.kind === "upload" && avatar.url !== failedUrl ? avatar.url : null;
  if (uploadUrl === null && address !== undefined) {
    return (
      <View
        testID={testID}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Blockie address={address} size={size} />
      </View>
    );
  }
  return (
    <View
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        overflow: "hidden",
        backgroundColor: "transparent",
      }}
    >
      <Image
        source={uploadUrl === null ? DEFAULT_AVATAR_SOURCE : { uri: uploadUrl }}
        recyclingKey={uploadUrl ?? "default"}
        contentFit="cover"
        cachePolicy="memory-disk"
        style={{ width: size, height: size }}
        accessibilityIgnoresInvertColors
        onError={uploadUrl === null ? undefined : () => setFailedUrl(uploadUrl)}
      />
    </View>
  );
}
