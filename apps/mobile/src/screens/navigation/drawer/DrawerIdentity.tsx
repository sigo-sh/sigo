// 抽屉身份区（ADR-0286 §3-1 / §7，SIGLA-2353）：头像 · 名字 · @username（未设名出短地址），右上角账户入口。
//
// 已登录：身份块整块点进「我」页（`useMyProfileHref`；ADR-0286 §3-1 2026-11-19 修订；长按复制地址）。
// 账户入口（ADR-0286 §3-1 2026-11-20 第三次修订）：右上角 ⋯ 拉账户 sheet（`AccountsSheet`，全 App 唯一的账户
// 切换 / 管理面）。切换成功关抽屉、回到 Chats，并给一次 selection 触感。不放「另一个账户」快切头像：
// 没有文字提示、误触即换账户（仓位 / 挂单跟着换），交易 App 里风险大于省下的一次点按。
// 未登录：访客头像 + 「登录 / 创建账户」整块可点，走 `useAccountGate().requestLogin()`（原「访客点头像拉登录」）。
//
// 🔒 数据订阅挂在 `active` 上（ADR-0130）：抽屉关到底时 `AuthedIdentity` 不渲染，`useUserProfile` / 已保存账户
// 一个都不订阅；打开后靠 React Query 缓存即时出内容。
// 视觉照稿 `mobile-drawer`（SIGLA-2356）：身份区头像 52、名字 20 / 第二行 15；右上角 ⋯ 32。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import type { Href } from "expo-router";

import { shortenAddress, type Address } from "@sigla/shared-kernel";
import { useUserProfile, type UserAvatar as UserAvatarValue } from "@sigla/users";

import { AuthGate, useAuthedWalletIdentity } from "../../../platform/auth/AuthGate";
import { deriveWalletDisplayName } from "../../../platform/auth/loginIdentity";
import { useSavedAccounts } from "../../../platform/auth/useActiveSavedAccount";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { useAccountGate } from "../../../platform/trading-write-intent/accountGate";
import { Blockie, Icon, Skeleton, SkeletonBlocks, useLongPressCopyAddress } from "../../../ui";
import { AccountsSheetHost, useAccountsSheet } from "../../settings/account/AccountsSheet";
import { useMyProfileHref } from "../../traders/profile/useMyProfileHref";
import { UserAvatar } from "../../users/UserAvatar";

const IDENTITY_AVATAR_SIZE = 52;

/** 身份行的两种占位：身份未定（pending）与抽屉关着（不订阅数据）时出同一块骨架，打开后原位换真件。 */
function IdentitySkeleton() {
  return (
    <View testID="drawer-identity-skeleton" className="gap-[10px] px-[20px] pt-[14px]">
      <SkeletonBlocks className="h-[52px] w-[52px]">
        <Skeleton className="h-[52px] w-[52px] rounded-full" />
      </SkeletonBlocks>
      <Skeleton className="h-5 w-36" />
    </View>
  );
}

/** 未登录身份区（§7）：访客头像 + 「登录 / 创建账户」，整块点按拉登录。 */
function GuestIdentity() {
  const { t } = useLingui();
  const colors = useThemeColors();
  const { requestLogin } = useAccountGate();
  return (
    <Pressable
      testID="drawer-identity-guest"
      accessibilityRole="button"
      accessibilityLabel={t`Log in or create account`}
      onPress={() => void requestLogin()}
      className="gap-[10px] px-[20px] pb-2 pt-[14px]"
    >
      <Icon name="person-circle" size={IDENTITY_AVATAR_SIZE} color={colors.text3} />
      <View className="flex-row items-center gap-[4px]">
        <Text className="text-headline font-bold text-foreground">{t`Log in or create account`}</Text>
        <Icon name="chevron-forward" size={17} color={colors.text3} />
      </View>
    </Pressable>
  );
}

/** 本人头像：有资料头像走 `UserAvatar`（未上传回落 Blockie），否则 Blockie——身份区与账户行同一形象。 */
function SelfAvatar({
  address,
  avatar,
  size,
}: {
  readonly address: Address;
  readonly avatar: UserAvatarValue | undefined;
  readonly size: number;
}) {
  return avatar === undefined ? (
    <Blockie address={address} size={size} />
  ) : (
    <UserAvatar avatar={avatar} address={address} size={size} />
  );
}

/** 右上角 ⋯ 圆钮：32 见方、点按区扩到 44。 */
const CORNER_BUTTON_SIZE = 32;

/**
 * 已登录身份区：头像 / 名字 / @username 或短地址（整块进「我」页、长按复制地址）；右上角 ⋯ 拉账户 sheet
 * （切换 / 添加 / 行尾 ⋮ 进账户详情）。
 */
function AuthedIdentity({
  address,
  onNavigate,
}: {
  readonly address: Address;
  readonly onNavigate: (href: Href) => void;
}) {
  const { i18n, t } = useLingui();
  const colors = useThemeColors();
  const identity = useAuthedWalletIdentity();
  const { accounts } = useSavedAccounts();
  const account = accounts.find((saved) => saved.address === address);
  const shortAddress = shortenAddress(address);
  const walletName =
    identity === undefined
      ? shortAddress
      : deriveWalletDisplayName(i18n, { nickname: account?.nickname }, address);
  const own = useUserProfile();
  const profile = own.stale || own.error !== null ? null : own.profile;
  const name = profile?.displayName ?? walletName;
  const username = profile?.username ?? null;
  const avatar = username === null ? undefined : profile?.avatar;
  const longPressCopy = useLongPressCopyAddress(address);
  const myProfileHref = useMyProfileHref(address);
  const accountsSheet = useAccountsSheet({ navigate: onNavigate });

  return (
    <View className="px-[20px] pt-[14px]">
      <Pressable
        testID="drawer-identity"
        accessibilityRole="button"
        accessibilityLabel={username === null ? name : `${name}, @${username}`}
        accessibilityHint={t`View profile`}
        onPress={() => onNavigate(myProfileHref)}
        onLongPress={longPressCopy.onLongPress}
        className="gap-[10px] self-start"
      >
        <SelfAvatar address={address} avatar={avatar} size={IDENTITY_AVATAR_SIZE} />
        <View className="gap-px">
          <Text numberOfLines={1} className="text-headline font-bold text-foreground">
            {name}
          </Text>
          {/* 第二行给新信息：设了 username 出 @username，否则短地址（不再把名字重复一遍） */}
          {username === null ? (
            <Text numberOfLines={1} className="font-mono text-title text-muted-foreground">
              {shortAddress}
            </Text>
          ) : (
            <Text numberOfLines={1} className="text-title text-muted-foreground">
              {`@${username}`}
            </Text>
          )}
        </View>
      </Pressable>
      {/* 右上角入口与头像顶对齐；与身份块是兄弟件（嵌套可点件在 iOS 读屏下会被吞掉） */}
      <View
        className="absolute right-[20px] top-[14px] flex-row items-center"
        style={{ height: IDENTITY_AVATAR_SIZE }}
      >
        <Pressable
          testID="drawer-accounts"
          accessibilityRole="button"
          accessibilityLabel={t`Accounts`}
          accessibilityHint={t`Manage accounts`}
          hitSlop={6}
          onPress={() => void accountsSheet.open()}
          className="items-center justify-center rounded-full border border-hair"
          style={{ width: CORNER_BUTTON_SIZE, height: CORNER_BUTTON_SIZE }}
        >
          <Icon name="ellipsis-horizontal" size={18} color={colors.foreground} />
        </Pressable>
      </View>
      <AccountsSheetHost controls={accountsSheet} />
    </View>
  );
}

/**
 * 身份区外壳。`active` = 抽屉内容态（见 `GlobalDrawer`）：关到底时已登录身份区不渲染 ⇒ 数据不订阅；
 * 身份未定与关着共用一块骨架（都在面板外或不可见，用户看不到切换）。
 */
export function DrawerIdentity({
  active,
  onNavigate,
}: {
  readonly active: boolean;
  readonly onNavigate: (href: Href) => void;
}) {
  return (
    <AuthGate
      pending={<IdentitySkeleton />}
      guest={<GuestIdentity />}
      authed={(address) =>
        active ? <AuthedIdentity address={address} onNavigate={onNavigate} /> : <IdentitySkeleton />
      }
    />
  );
}
