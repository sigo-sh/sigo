// 抽屉内容（ADR-0286 §3 / §7，SIGLA-2351 曳光弹 → SIGLA-2353 补全 → SIGLA-2354 提醒 → SIGLA-2356 照稿）：
// 身份区 + 账户原地切换 + 待签名横幅 + 全部条目 + 未登录态。
//
// 推页时序（ADR-0286 §6 第 5 条，2026-11-14 定稿）：push 目标页（root-Stack 覆盖层，直接盖上来）**不带动抽屉**，
// 抽屉保持展开态当背景；等 push 转场走完、屏幕被新页盖住之后，宿主才在背后把它瞬时归位（`closeDrawerAfterPush`）。
// 这样主页面从不演「收回」——在推页同一拍归位会让转场第一帧闪一下。返回时回到 tab 根页，抽屉已是关的。
// 条目集按登录态两套（§7）：已登录五条主区 + 一条底部，未登录只剩探索与设置。
// 推送偏好只走设置 → Notifications（与设置页同落 `/notifications`），抽屉主区不再挂入口。
//
// 待签名横幅只在有待签请求时渲染（§3-2），没有时整块不出现、不占位置；与头像红点同一份判定，见 `useDrawerActivity`。
//
// 视觉照稿 `mobile-drawer`（SIGLA-2356）：条目行高 48 / 图标 22 / 字 `text-title-lg`（稿 17）/ 行内边距 20；
// 条目字重 2026-11-21 由稿的 400 提到 500（`font-medium`）——纯白底无分隔线时 400 偏轻，500 仍低于身份区 700 与
// 待签横幅 600，层级不变；从稿的 400 到 500 属于偏离稿面，设计稿镜像待 `design-edit` 同步；
// 条目**不带**跳转箭头（只有「Manage accounts」行有）。主区与底部之间以发丝线分开，底部钉住 bottom inset。
//
// 🔒 `active` = 抽屉内容态（`GlobalDrawer` 判）：关到底时身份区不渲染，数据订阅归零（ADR-0130）。
import { Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Plural, useLingui } from "@lingui/react/macro";
import { useRouter, type Href } from "expo-router";

import type { Address } from "@sigla/shared-kernel";

import { useAuthGateBranch } from "../../../platform/auth/AuthGate";
import { closeDrawerAfterPush } from "../../../platform/navigation/drawer/drawerController";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Icon, type IconName } from "../../../ui";
import { useMyProfileHref } from "../../traders/profile/useMyProfileHref";
import { DrawerIdentity } from "./DrawerIdentity";
import { cycleDrawerPerfMode, useDrawerPerfMode } from "./drawerPerfProbe";
import { useDrawerActivity } from "./useDrawerActivity";

/**
 * 底部下留白：稿是 `padding: 6px 0 34px`（照 home indicator 安全区留满 34），底部只剩一行设置时
 * 那段空白显得空，收成 12 —— 行内图标与文字仍在家指示条之上，只把行底的空白让进手势带。
 */
const FOOTER_BOTTOM_PADDING = 12;

interface DrawerRow {
  readonly testID: string;
  readonly label: string;
  readonly icon: IconName;
  /** 落点。 */
  readonly href: Href;
}

/**
 * 一条抽屉条目（稿 `mobile-drawer` 主区 / 底部行）：图标 22 + 标签，行高 48、内边距 20。
 */
function DrawerRow({
  row,
  onNavigate,
}: {
  readonly row: DrawerRow;
  readonly onNavigate: (href: Href) => void;
}) {
  const colors = useThemeColors();
  const { href, testID, label, icon } = row;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => onNavigate(href)}
      className="h-[48px] flex-row items-center gap-[16px] px-[20px]"
    >
      <Icon name={icon} size={22} color={colors.foreground} />
      <Text className="flex-1 text-title-lg font-medium text-foreground">{label}</Text>
    </Pressable>
  );
}

/** 待签名请求横幅（§3-2）：只在有待签请求时出现，点了进 sign-requests。 */
function PendingSignRequestsBanner({
  count,
  onPress,
}: {
  readonly count: number;
  readonly onPress: () => void;
}) {
  const colors = useThemeColors();
  return (
    <View className="pt-3 px-gutter">
      <Pressable
        testID="drawer-sign-requests"
        accessibilityRole="button"
        onPress={onPress}
        className="min-h-[48px] flex-row items-center gap-[10px] rounded-card bg-fill-2 py-3 pl-[14px] pr-3"
      >
        <Icon name="laptop-outline" size={20} color={colors.short} />
        <Text className="flex-1 text-title font-semibold text-foreground">
          <Plural value={count} one="# request to sign" other="# requests to sign" />
        </Text>
        <Icon name="chevron-forward" size={15} color={colors.text3} />
      </Pressable>
    </View>
  );
}

export function DrawerContent({ active }: { readonly active: boolean }) {
  const { t } = useLingui();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const branch = useAuthGateBranch();
  const guest = branch.kind === "guest";
  const activity = useDrawerActivity();
  const push = (href: Href) => {
    router.push(href);
    // 抽屉的归位等 push 转场走完（宿主负责），这里只登记「推完再归位」——主页面不演收回。
    closeDrawerAfterPush();
  };

  const mainRows: readonly DrawerRow[] = guest
    ? [
        {
          testID: "drawer-row-earn",
          label: t`Earn`,
          icon: "layers-outline",
          href: "/earn",
        },
        {
          testID: "drawer-row-leaderboard",
          label: t`Leaderboard`,
          icon: "stats-chart-outline",
          href: "/leaderboard",
        },
      ]
    : [
        {
          testID: "drawer-row-strategies",
          label: t`Strategies`,
          icon: "trending-up-outline",
          href: "/strategies",
        },
        {
          testID: "drawer-row-earn",
          label: t`Earn`,
          icon: "layers-outline",
          href: "/earn",
        },
        {
          testID: "drawer-row-leaderboard",
          label: t`Leaderboard`,
          icon: "stats-chart-outline",
          href: "/leaderboard",
        },
        {
          testID: "drawer-row-history",
          label: t`Trade history`,
          icon: "time-outline",
          href: "/history",
        },
        {
          testID: "drawer-row-referrals",
          label: t`Referrals`,
          icon: "gift-outline",
          href: "/referrals",
        },
      ];
  // 底部固定：设置恒在（§7）。
  const footRows: readonly DrawerRow[] = [
    {
      testID: "drawer-row-settings",
      label: t`Settings`,
      icon: "settings-outline",
      href: "/preferences",
    },
  ];

  return (
    <View className="flex-1" style={{ paddingTop: insets.top }}>
      {/* 中段单独滚动：身份区 + 横幅 + 主区；底部设置恒钉底、不被挤走（§3-4）。 */}
      <ScrollView className="flex-1" contentContainerClassName="pb-3">
        <DrawerIdentity active={active} onNavigate={push} />
        {!guest && activity.pendingSignRequests > 0 && (
          <PendingSignRequestsBanner
            count={activity.pendingSignRequests}
            onPress={() => push("/sign-requests")}
          />
        )}
        <View className="pb-3 pt-[10px]">
          {branch.kind === "authed" &&
            (active ? (
              <MyProfileRow address={branch.address} onNavigate={push} />
            ) : (
              <DrawerRow row={profileRow(t`Profile`, branch.address)} onNavigate={push} />
            ))}
          {mainRows.map((row) => (
            <DrawerRow key={row.testID} row={row} onNavigate={push} />
          ))}
        </View>
      </ScrollView>
      <View
        className="border-t border-hair pt-[6px]"
        style={{ paddingBottom: FOOTER_BOTTOM_PADDING }}
      >
        {footRows.map((row) => (
          <DrawerRow key={row.testID} row={row} onNavigate={push} />
        ))}
      </View>
      {__DEV__ ? <DevPerfModeToggle /> : null}
    </View>
  );
}

function profileRow(label: string, address: Address, href?: Href): DrawerRow {
  return {
    testID: "drawer-row-profile",
    label,
    icon: "person-circle-outline",
    href: href ?? { pathname: "/traders/[address]", params: { address } },
  };
}

/**
 * 「Profile」行与身份区同一张「我」页（ADR-0286 §3-1 2026-11-19 修订）。落点要读本人资料，只在抽屉
 * 展开（`active`）时挂这个组件；关着时出同一行的静态版（看不见也点不到），不订阅（ADR-0130）。
 */
function MyProfileRow({
  address,
  onNavigate,
}: {
  readonly address: Address;
  readonly onNavigate: (href: Href) => void;
}) {
  const { t } = useLingui();
  const href = useMyProfileHref(address);
  return <DrawerRow row={profileRow(t`Profile`, address, href)} onNavigate={onNavigate} />;
}

/** dev 包专用：抽屉性能闸的测帧 / JS 压测开关（`[drawer-perf]` 口径，见 drawerPerfProbe）。不进生产、不进 i18n。 */
function DevPerfModeToggle() {
  const mode = useDrawerPerfMode();
  return (
    <Pressable
      testID={`drawer-dev-perf-${mode}`}
      accessibilityRole="button"
      onPress={cycleDrawerPerfMode}
      className="mt-6 px-gutter py-3"
    >
      <Text className="text-label text-text-3">{`[dev] perf: ${mode}`}</Text>
    </Pressable>
  );
}
