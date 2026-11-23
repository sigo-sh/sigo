/**
 * Settings 条目目录（ADR-0234）：每个条目 = 一个可搜索、可深链（`#<id>`）的行或整块。
 *
 * 只订阅各 context / 包的根导出 hook，不持有、不转存任何偏好（ADR-0234 §1）。
 * `id` 是稳定 kebab-case，Bot 工具的深链直接引用它——改名等于破坏链接。
 */
import type { ReactNode } from "react";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import {
  ColorPreferenceField,
  NotificationSettingsField,
  NumberFormatField,
} from "@sigla/trade-settings/web";

import { BuilderFeeSection, FavoriteSyncTools, WalletSection } from "@/account";
import { LangSwitch } from "@/layout/components/LangSwitch";
import { isDesktopShell, isTestnet } from "@/platform/shell/env";
import { ThemePreferenceToggle } from "@/platform/theme/ThemePreferenceToggle";

import { DevicesSection } from "./DevicesSection";
import { DmPolicyControl } from "./DmPolicyControl";
import { DmPushPreviewControl } from "./DmPushPreviewControl";
import { NetworkSection } from "./NetworkSection";
import { ProfileEntryControl } from "./ProfileEntryControl";
import { ReadReceiptsControl } from "./ReadReceiptsControl";
import {
  ApiWalletsLink,
  BotConnectionsLink,
  BotLink,
  BotSkillsLink,
  ConfirmOrdersControl,
  HideBalancesControl,
  NetworkControl,
  PhoneRequestsControl,
  SignalsFromComputerControl,
  TradingKeyControl,
} from "./settingsControls";
import type { SettingsSectionId } from "./settingsModel";

interface ItemBase {
  readonly id: string;
  readonly section: SettingsSectionId;
  readonly label: MessageDescriptor;
  readonly description?: MessageDescriptor;
  /** 渲染期判定（如 DEV-only）；缺省恒可用。判定放渲染期，单测才能 stubEnv。 */
  readonly isAvailable?: () => boolean;
}
/** 行：由页面包成 SettingsRow（label + description + 右侧控件）。 */
interface RowItem extends ItemBase {
  readonly kind: "row";
  readonly control: ReactNode;
}
/** 整块：自带标题与容器（现有 Section 组件），页面只加锚点。 */
interface BlockItem extends ItemBase {
  readonly kind: "block";
  readonly content: ReactNode;
}
export type SettingsItem = RowItem | BlockItem;

export const SETTINGS_ITEMS: readonly SettingsItem[] = [
  // ── Account ──
  {
    kind: "block",
    id: "wallet",
    section: "account",
    label: msg`Wallet`,
    description: msg`Master and agent wallet`,
    content: <WalletSection />,
  },
  {
    kind: "row",
    id: "api-wallets",
    section: "account",
    label: msg`API wallets`,
    description: msg`Keys that can trade for this account on Hyperliquid`,
    control: <ApiWalletsLink />,
  },
  {
    kind: "row",
    id: "profile",
    section: "account",
    label: msg`Profile`,
    description: msg`Name and avatar shown on leaderboards`,
    control: <ProfileEntryControl kind="profile" />,
    isAvailable: () => isTestnet,
  },
  {
    kind: "row",
    id: "username",
    section: "account",
    label: msg`Username`,
    description: msg`3–20 letters or numbers. Change it once every 14 days.`,
    control: <ProfileEntryControl kind="username" />,
    isAvailable: () => isTestnet,
  },
  {
    kind: "block",
    id: "favorites",
    section: "account",
    label: msg`Import this browser’s favorites`,
    content: <FavoriteSyncTools />,
    isAvailable: () => isTestnet,
  },
  // ── Devices ──
  {
    kind: "block",
    id: "devices",
    section: "devices",
    label: msg`Devices`,
    description: msg`Your phone and the computers logged in to this account`,
    content: <DevicesSection />,
  },
  // ── Security & privacy ──
  {
    kind: "row",
    id: "trading-key",
    section: "security",
    label: msg`Trading key`,
    description: msg`The key this device uses to trade for you`,
    control: <TradingKeyControl />,
  },
  {
    kind: "row",
    id: "signals-from-computer",
    section: "security",
    label: msg`Signals from this computer`,
    description: msg`When bots use this Mac, Sigla receives security and usage signals. They carry no file paths, page addresses, commands or computer name, and can’t be turned off.`,
    control: <SignalsFromComputerControl />,
    isAvailable: () => isDesktopShell,
  },
  {
    kind: "row",
    id: "phone-requests",
    section: "security",
    label: msg`Phone requests`,
    description: msg`Requests waiting for approval on your phone`,
    control: <PhoneRequestsControl />,
  },
  {
    kind: "row",
    id: "hide-balances",
    section: "security",
    label: msg`Hide balances`,
    description: msg`Mask balances and PnL across the app`,
    control: <HideBalancesControl />,
  },
  {
    kind: "row",
    id: "read-receipts",
    section: "security",
    label: msg`Read receipts`,
    description: msg`Show when you’ve read a message. Turn off and you won’t see theirs either.`,
    control: <ReadReceiptsControl />,
  },
  {
    kind: "row",
    id: "dm-policy",
    section: "security",
    label: msg`Who can message you`,
    description: msg`People you don’t follow land in Requests. Changing this never cuts off conversations you’ve already accepted.`,
    control: <DmPolicyControl />,
  },
  {
    kind: "row",
    id: "dm-push-preview",
    section: "security",
    label: msg`Show message preview`,
    description: msg`Off: notifications show the sender’s name and “New message”.`,
    control: <DmPushPreviewControl />,
  },
  // ── General ──
  {
    kind: "row",
    id: "theme",
    section: "general",
    label: msg`Theme`,
    control: <ThemePreferenceToggle />,
  },
  {
    kind: "row",
    id: "language",
    section: "general",
    label: msg`Language`,
    control: <LangSwitch />,
  },
  {
    kind: "block",
    id: "colors",
    section: "general",
    label: msg`Colors`,
    description: msg`Up and down colors`,
    content: <ColorPreferenceField />,
  },
  {
    kind: "block",
    id: "number-format",
    section: "general",
    label: msg`Number formatting`,
    content: <NumberFormatField />,
  },
  {
    kind: "block",
    id: "notifications",
    section: "general",
    label: msg`Notifications`,
    description: msg`Fill notifications and sound`,
    content: <NotificationSettingsField />,
  },
  // ── Bot ──
  {
    kind: "row",
    id: "model-key",
    section: "agent",
    label: msg`Model key`,
    description: msg`The model your Bot runs on`,
    control: <BotLink testId="settings-model-key-link" />,
  },
  {
    kind: "row",
    id: "bot-profile",
    section: "agent",
    label: msg`Profile`,
    description: msg`Your Bot's name and instructions`,
    control: <BotLink testId="settings-bot-profile-link" />,
  },
  {
    kind: "row",
    id: "bot-connections",
    section: "agent",
    label: msg`Connectors`,
    description: msg`Accounts your bots can use`,
    control: <BotConnectionsLink />,
  },
  {
    kind: "row",
    id: "bot-skills",
    section: "agent",
    label: msg`Skills`,
    description: msg`Methods your bots read when a task matches`,
    control: <BotSkillsLink />,
  },
  {
    kind: "row",
    id: "usage",
    section: "agent",
    label: msg`Usage`,
    description: msg`What your Bot has used`,
    control: <BotLink testId="settings-usage-link" />,
  },
  // ── Trading ──
  {
    kind: "row",
    id: "confirm-orders",
    section: "trading",
    label: msg`Confirm orders`,
    description: msg`Ask before placing an order`,
    control: <ConfirmOrdersControl />,
  },
  {
    kind: "block",
    id: "builder-fee",
    section: "trading",
    label: msg`Builder fee`,
    content: <BuilderFeeSection />,
  },
  {
    kind: "row",
    id: "network",
    section: "trading",
    label: msg`Network`,
    description: msg`The Hyperliquid network this build trades on`,
    control: <NetworkControl />,
  },
  {
    kind: "block",
    id: "network-switch",
    section: "trading",
    label: msg`Switch network`,
    description: msg`Development builds only`,
    content: <NetworkSection />,
    isAvailable: () => import.meta.env.DEV,
  },
];
