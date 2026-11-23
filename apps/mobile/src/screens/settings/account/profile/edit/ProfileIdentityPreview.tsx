// 编辑页顶部的实时预览（SIGLA-1633）：头像 + 展示名规则与资料页一致
// （有昵称 = 昵称主标题 + @用户名；无昵称 = 只显示用户名，不重复）。
import { Text, View } from "react-native";

import type { UserAvatar as UserAvatarValue } from "@sigla/users";

import { Spinner } from "../../../../../ui";
import { UserAvatar } from "../../../../users/UserAvatar";
import { profileHeading } from "../profileHeading";

interface ProfileIdentityPreviewProps {
  readonly username: string;
  /**
   * 当前草稿的有效昵称：纯空白已归成 `null`（= 清空，回落到用户名）、值已归一 NFC；
   * 但首尾非法空格**原样保留**（不 trim 掩盖错误），由字段校验行给出原因。
   */
  readonly displayName: string | null;
  readonly avatar: UserAvatarValue;
  /** 本人钱包地址：未上传头像时预览 Blockie，与抽屉一致。 */
  readonly address: string;
  /** 头像上传 / 移除在途：头像上盖一层转圈（SIGLA-1963）。 */
  readonly avatarBusy?: boolean;
}

export function ProfileIdentityPreview({
  username,
  displayName,
  avatar,
  address,
  avatarBusy = false,
}: ProfileIdentityPreviewProps) {
  const heading = profileHeading({ username, displayName });

  return (
    <View className="items-center">
      <View>
        <UserAvatar
          avatar={avatar}
          address={address}
          size={92}
          testID="profile-edit-avatar-preview"
        />
        {avatarBusy && (
          <View
            testID="profile-edit-avatar-busy"
            className="absolute inset-0 items-center justify-center rounded-full bg-fill-2"
          >
            <Spinner tone="neutral" />
          </View>
        )}
      </View>
      <View className="mt-3.5 max-w-full items-center">
        <Text
          testID="profile-edit-preview-title"
          numberOfLines={1}
          className="text-headline font-extrabold tracking-tight text-foreground"
        >
          {heading.title}
        </Text>
        {heading.secondaryUsername !== null && (
          <Text
            testID="profile-edit-preview-username"
            numberOfLines={1}
            className="mt-0.5 font-normal text-body text-muted-foreground"
          >
            {`@${heading.secondaryUsername}`}
          </Text>
        )}
      </View>
    </View>
  );
}
