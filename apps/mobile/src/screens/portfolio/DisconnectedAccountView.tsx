// Account 屏未登录态（SIGLA-1065）—— 照稿 screen-portfolio.jsx `PortfolioScreen` 的 `!connected` 分支：
// 钱包头（与 Home / 已登录态共用 `WalletTopBar`，ADR-0286 §4 修订后不放抽屉触发件；稿右侧
// bell / qr / transfer + 底边 hair 已于 SIGLA-1455 统一为 bell + 齿轮、无线，偏离理由见该文件头）→ Account Value `$0.00`
// + 中性徽标 → Connect wallet 主按钮 → 置灰 Deposit / Withdraw / Transfer → 三行 0 值 → 「No positions yet」空态。
//
// 全部数字是**字面量占位**，不读任何账户来源——guest 分支连摘要读都不挂，缓存里的旧账户值无从漏出来。
// 钱包头以下的可点元素一律拉起现有登录入口 `useAccountGate().requestLogin()`（ADR-0063 / ADR-0233），与首页 guest banner 同一条路；
// 钱包头的铃铛 / 齿轮与已登录态同去处（通知页 / Preferences 不要求登录）。
//
// 与稿的两处平台换算（非偏离）：
//   · 稿的 `T.surface` 卡面 / 图标底座在 light 档与白画布同值会整块隐形：卡面走 `Card`（light 补 hair），
//     空态图标底座走 `bg-fill-3`（dark 逐字 = surface，light 沉一档灰井）。
//   · 稿的 `positions` 自绘字形在 Ionicons 里取最近的 `reader-outline`（方框 + 文字行）。
// 照稿而与已登录态不同的一处（刻意）：三行文案照稿 `Margin in Use` / `Unrealized PnL`，不追已登录 Perps 账户卡的行集——这里是占位总览，不是那张卡的空态。
import { Pressable, ScrollView, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { TabBarSpacer } from "../../platform/navigation/TabBarSpacer";
import { useThemeColors } from "../../platform/theme/useThemeColors";
import { useAccountGate } from "../../platform/trading-write-intent/accountGate";
import { Button, Card, Icon, IconHero, Row, Screen, Tag, type IconName } from "../../ui";
import { WalletTopBar } from "./header/WalletTopBar";

const QUICK_ACTIONS: ReadonlyArray<{
  icon: IconName;
  key: "deposit" | "withdraw" | "transfer";
}> = [
  { icon: "arrow-down-outline", key: "deposit" },
  { icon: "arrow-up-outline", key: "withdraw" },
  { icon: "swap-horizontal-outline", key: "transfer" },
];

/** 置灰快捷键：块样式与已登录 `QuickActions` 同稿（fill-2 / 66 高 / 圆角 10），整排 opacity .55 示意未连接，点按仍走登录（不是 disabled——disabled 会吞掉点按）。 */
function GuestQuickActions() {
  const { requestLogin } = useAccountGate();
  const colors = useThemeColors();
  const { t } = useLingui();
  const labels = { deposit: t`Deposit`, withdraw: t`Withdraw`, transfer: t`Transfer` };
  return (
    <View className="mt-4 flex-row gap-2 opacity-55">
      {QUICK_ACTIONS.map((action) => (
        <Pressable
          key={action.key}
          testID={`portfolio-guest-quick-${action.key}`}
          accessibilityRole="button"
          onPress={() => void requestLogin()}
          // radius-exempt: 快捷操作块 66 高 / 圆角 10，与已登录 `QuickActions` 同稿 `mobile-portfolio`
          className="h-[66px] flex-1 items-center justify-center gap-1.5 rounded-[10px] bg-fill-2"
        >
          <Icon name={action.icon} size={18} color={colors.foreground} />
          <Text className="text-label font-semibold text-foreground">{labels[action.key]}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function ZeroRows() {
  const { t } = useLingui();
  const rows: ReadonlyArray<{ key: string; label: string; value: string }> = [
    { key: "available-margin", label: t`Available Margin`, value: "$0.00" },
    { key: "margin-in-use", label: t`Margin in Use`, value: "$0.00" },
    { key: "unrealized-pnl", label: t`Unrealized PnL`, value: "+$0.00" },
  ];
  return (
    <Card pad="none" className="mt-4">
      <View className="px-gutter py-1">
        {rows.map((row, i) => (
          <Row
            key={row.key}
            divider={i > 0}
            label={row.label}
            value={row.value}
            testID={`portfolio-guest-${row.key}`}
          />
        ))}
      </View>
    </Card>
  );
}

export function DisconnectedAccountView() {
  const { t } = useLingui();
  const { requestLogin } = useAccountGate();

  return (
    <Screen surface="plain">
      <WalletTopBar />

      <ScrollView contentContainerClassName="px-gutter pt-1" keyboardShouldPersistTaps="handled">
        <View className="px-0.5 pb-1 pt-2">
          <Text className="text-body font-medium text-text-3">{t`Account Value`}</Text>
          <Text className="mt-[3px] text-display-lg tracking-[-0.02em] text-foreground font-mono-bold">
            $0.00
          </Text>
          <View className="mt-1 flex-row items-center gap-2">
            <Tag tone="neutral">+$0.00 (0.00%)</Tag>
            <Text className="font-normal text-label text-text-3">{t`Today`}</Text>
          </View>
        </View>

        <Button
          testID="portfolio-login-cta"
          size="large"
          full
          onPress={() => void requestLogin()}
          className="mt-4"
        >
          {t`Connect wallet`}
        </Button>

        <GuestQuickActions />
        <ZeroRows />

        <IconHero
          icon="reader-outline"
          tone="neutral"
          title={t`No positions yet`}
          className="mt-7 max-w-[280px] self-center"
        >
          {t`Connect a wallet to view your balances, positions and trading activity.`}
        </IconHero>

        <TabBarSpacer />
      </ScrollView>
    </Screen>
  );
}
