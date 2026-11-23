// 抽屉触发件（ADR-0286 §4，SIGLA-2351 → 照稿 SIGLA-2356）：只在 Chats 首页顶栏左槽的
// 当前账户头像，点按打开全局抽屉（Trade / Account / Search 根页不放，见 ADR-0286 §4 及其 2026-11-19 修订）。
// 用头像而不用 ☰：多账户产品里头像同时告诉用户当前是哪个账户。三态按 `AuthGate` 出，**三态都能点开抽屉**：
// pending = 圆骨架 · guest = 访客人像 · authed = 资料头像（有用户名时；未上传回落 Blockie）否则 Blockie。
// 红点（SIGLA-2354）：已登录且有未读通知 / 待签名请求时出现在头像右上角，读屏名追加「new activity」。
// 几何：头像 36。iOS 26+ 这 36 就是栏按钮宿主，系统玻璃向外扩 4 画成视觉 44、距边 16
// （SIGLA-1718），左缘与列表 gutter 16 对齐；旧系统没有这圈玻璃，命中框自己留 44，头像居中。
// 红点 10、状态色 `short`（= canvas 的 --destructive）、外圈 2pt `background` 描边把它从头像上剥出来。
// 放顶栏时走 `Header left` 默认玻璃底（iOS 27 栏按钮），不再把系统玻璃关掉。
import type { ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { shortenAddress, type Address } from "@sigla/shared-kernel";
import { useUserProfile } from "@sigla/users";

import { AuthGate, useAuthedWalletIdentity } from "../../../platform/auth/AuthGate";
import { deriveWalletDisplayName } from "../../../platform/auth/loginIdentity";
import { useSavedAccounts } from "../../../platform/auth/useActiveSavedAccount";
import { openDrawer } from "../../../platform/navigation/drawer/drawerController";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { useUserProfileEntryAvailable } from "../../../platform/users/useUserProfileEntryAvailable";
import { Blockie, Icon, Skeleton, SkeletonBlocks, supportsLiquidGlass } from "../../../ui";
import { UserAvatar } from "../../users/UserAvatar";
import { useDrawerActivity } from "./useDrawerActivity";

const AVATAR_SIZE = 36;

// iOS 26+ 栏按钮宿主 36（玻璃扩到视觉 44、距边 16）。旧系统命中框 44，头像仍是 36 居中。
const GLASS = supportsLiquidGlass(Platform);

/** 头像右上角的活动红点（§4）：未读通知或待签名请求任一非零时出现，guest 永远不带。 */
function ActivityDot({ testID }: { readonly testID: string }) {
  return (
    // 描边画成外圈（14 = 10 + 2×2），与稿的 box-shadow 0 0 0 2px 同形。
    // 挂在 36 头像盒上：外圈比头像角多出 3pt，内圈就落在角上（44 命中框里等于距框 1pt）。
    <View
      testID={`${testID}-dot`}
      className="absolute -right-[3px] -top-[3px] size-[14px] items-center justify-center rounded-full bg-background"
    >
      <View className="size-[10px] rounded-full bg-short" />
    </View>
  );
}

function TriggerFrame({
  label,
  testID,
  dot,
  children,
}: {
  readonly label: string;
  readonly testID: string;
  readonly dot: boolean;
  readonly children: ReactNode;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={openDrawer}
      // 字面 px：NativeWind inlineRem=14，间距类会按 14 折算，与稿值对不上
      className={`${GLASS ? "h-[36px] w-[36px]" : "h-[44px] w-[44px]"} items-center justify-center`}
    >
      <View className="h-[36px] w-[36px] items-center justify-center">
        {children}
        {dot && <ActivityDot testID={testID} />}
      </View>
    </Pressable>
  );
}

function AuthedAvatar({ address, testID }: { readonly address: Address; readonly testID: string }) {
  const { i18n } = useLingui();
  const identity = useAuthedWalletIdentity();
  const { accounts } = useSavedAccounts();
  const account = accounts.find((saved) => saved.address === address);
  const shortAddress = shortenAddress(address);
  const { hasActivity } = useDrawerActivity();
  const name =
    identity === undefined
      ? shortAddress
      : deriveWalletDisplayName(i18n, { nickname: account?.nickname }, address);
  const profileEntry = useUserProfileEntryAvailable();
  const own = useUserProfile();
  const profile = profileEntry && !own.stale && own.error === null ? own.profile : null;
  const avatar = profile?.username ? profile.avatar : undefined;
  return (
    <TriggerFrame
      testID={testID}
      dot={hasActivity}
      label={
        hasActivity
          ? i18n._(
              msg({
                message: `Open menu, current account ${ph({ name })}, new activity`,
                comment:
                  "Screen reader label of the drawer trigger on the four tab roots; suffix marks unread notifications or pending sign requests.",
              }),
            )
          : i18n._(msg({ message: `Open menu, current account ${ph({ name })}` }))
      }
    >
      {avatar === undefined ? (
        <Blockie address={address} size={AVATAR_SIZE} />
      ) : (
        <UserAvatar avatar={avatar} address={address} size={AVATAR_SIZE} />
      )}
    </TriggerFrame>
  );
}

export function DrawerAvatarTrigger({ testID }: { readonly testID: string }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  return (
    <AuthGate
      pending={
        <TriggerFrame testID={testID} label={t`Open menu`} dot={false}>
          <SkeletonBlocks className="h-[36px] w-[36px]">
            <Skeleton className="h-[36px] w-[36px] rounded-full" />
          </SkeletonBlocks>
        </TriggerFrame>
      }
      guest={
        <TriggerFrame testID={testID} label={t`Open menu, not logged in`} dot={false}>
          <Icon name="person-circle" size={AVATAR_SIZE} color={colors.text3} />
        </TriggerFrame>
      }
      authed={(address) => <AuthedAvatar address={address} testID={testID} />}
    />
  );
}
