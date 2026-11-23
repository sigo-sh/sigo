// Bot 设置（设置重构 v2，SIGLA-2072，稿 `mobile-settings-bot`）——overlay `/bot-settings`，Settings 根的 Bot 行与 Agent 深链进入。
// 所有者级设置收成一页：顶部状态卡（运行 / 暂停，暂停与恢复只在这里）· Trading（授权 + 限额，`/bot-trading`）·
// Skills（`/bot-skills`，SIGLA-2495，值 = 条数）·
// Models & usage（值 = 托管的今日用量比例 / 自带 key 的「No limit」，`/bot-models`）· About you（画像已用 %，`/bot-profile`）·
// Where bots run（云电脑与你的电脑，`/bot-computers`，SIGLA-2261）·
// 页底「Delete all Bot data」。单个 bot 自己的设置在它的资料页（`BotDetailScreen`）。Connectors 只在设置根页一级入口（ADR-0335），
// 这里不重复。
import { ScrollView } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useBotModelAccess, useBotProfile, useBots, type ModelAccessView } from "@sigla/bot";
import { hostedUsageCard, profileUsedPercent } from "@sigla/bot/shell";
import { useBotSkills } from "@sigla/skills";
import { useDelegations } from "@sigla/trade-execution";
import { currentDelegation } from "@sigla/trade-execution/shell";

import { notify } from "../../platform/feedback/feedback";
import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { Header, Screen, SettingsGroup, SettingsRow } from "../../ui";
import { renewalDaysLeft } from "./delegation/renewalWindow";
import { BotComputerGroup } from "./owner/BotComputerGroup";
import { BotDeleteAllData } from "./owner/BotDeleteAllData";
import { BotOwnerStatusCard } from "./owner/BotOwnerStatusCard";
import { useBotOwnerSession } from "./useBotOwnerSession";

export function BotSettingsScreen() {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const botCount = useBots(session, demand).data?.length;
  const profile = useBotProfile(session, demand);
  const access = useBotModelAccess(session, demand).data;
  const delegations = useDelegations(session, demand);
  // Skills 行的值 = 库里 skill 条数（SIGLA-2495）
  const skillCount = useBotSkills(session, demand).data?.length;
  // 画像只给「已用 %」（条数与 token 两个上限里占得较多的那个，SIGLA-2024），不露条数
  const profileUsed = profile.data === undefined ? undefined : profileUsedPercent(profile.data);

  const usageValue = (view: ModelAccessView) =>
    view.mode === "byok"
      ? t`No limit`
      : t({ message: `${hostedUsageCard(view.usage, new Date()).usedPercent}% today` });

  // Trading 行的值：Off / On / 剩 N 天（进续期窗口）；7 天内再带警示点（口径同 Settings 的 Needs attention）
  let tradingValue: string | undefined;
  let expiring = false;
  if (delegations.data !== undefined) {
    const nowMs = delegations.dataUpdatedAt;
    const current = currentDelegation(delegations.data.delegations, "hl", nowMs);
    const daysLeft = renewalDaysLeft(current, nowMs);
    expiring = current.expiringSoon;
    tradingValue =
      current.phase === "none"
        ? t({ message: "Off", context: "toggle-value" })
        : daysLeft === undefined
          ? current.phase === "confirming"
            ? t`Confirming…`
            : t`On`
          : daysLeft === 1
            ? t`1 day left`
            : t({ message: `${daysLeft} days left` });
  }

  return (
    <Screen surface="grouped" underHeader testID="bot-settings-screen">
      <Header title={t`Bot`} border={false} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-[24px] px-gutter pb-10 pt-[12px]"
      >
        <BotOwnerStatusCard session={session} demand={demand} botCount={botCount} />
        <SettingsGroup
          footer={t`Shared by all your bots. Each bot’s own settings are on its profile.`}
        >
          <SettingsRow
            testID="bot-settings-trading"
            label={t`Trading`}
            {...(tradingValue === undefined ? {} : { value: tradingValue })}
            trailingDot={expiring}
            chevron
            accessibilityRole="button"
            onPress={() => router.push("/bot-trading")}
          />
          <SettingsRow
            testID="bot-settings-skills"
            label={t`Skills`}
            {...(skillCount === undefined ? {} : { value: String(skillCount) })}
            chevron
            accessibilityRole="button"
            onPress={() => router.push("/bot-skills")}
          />
          <SettingsRow
            testID="bot-settings-models"
            label={t`Models & usage`}
            {...(access === undefined ? {} : { value: usageValue(access) })}
            chevron
            accessibilityRole="button"
            onPress={() => router.push("/bot-models")}
          />
          <SettingsRow
            testID="bot-settings-profile"
            label={t`About you`}
            {...(profileUsed === undefined
              ? {}
              : { value: i18n._(msg({ message: `${ph({ profileUsed })}% used` })) })}
            chevron
            accessibilityRole="button"
            onPress={() => router.push("/bot-profile")}
          />
        </SettingsGroup>
        <SettingsGroup>
          <SettingsRow
            testID="bot-settings-computers"
            label={t`Where bots run`}
            chevron
            accessibilityRole="button"
            last
            onPress={() => router.push("/bot-computers")}
          />
        </SettingsGroup>
        <BotComputerGroup session={session} demand={demand} />
        <BotDeleteAllData
          session={session}
          onDeleted={() => {
            notify(t`All Bot data deleted.`, "success");
            router.back();
          }}
        />
      </ScrollView>
    </Screen>
  );
}
