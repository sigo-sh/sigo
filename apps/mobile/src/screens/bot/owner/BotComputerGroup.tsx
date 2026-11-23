// Bot 设置「Computer」区（SIGLA-2211，规格 `docs/bot/computer.md` §9.5，稿 `mobile-settings-bot` · Computer 组 +
// `mobile-settings-bot-sheet-reset-computer`）：所有者级、名下 bot 共用一台。状态（Running / Idle / Not set up / Turned off）
// + 重置（二次确认，说明产物保留）；最近一次重置与运营封禁（`computer_reset` / `computer_banned` 两条所有者级审计）
// 就地渲染在组注释里——规格里的「Bot 活动视图」两壳都没有，见票面偏差（与 web `ComputerSection` 同口径）。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useBotComputer, useResetComputer } from "@sigla/execution-target";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import { notify } from "../../../platform/feedback/feedback";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import { SettingsGroup, SettingsRow, useConfirmDestructive } from "../../../ui";

export function BotComputerGroup({
  session,
  demand,
}: {
  session: UserSessionMetadata | null | undefined;
  demand: MarketDataDemand;
}) {
  const { t, i18n } = useLingui();
  const computer = useBotComputer(session, demand);
  const reset = useResetComputer(session);
  const confirmDestructive = useConfirmDestructive();
  const view = computer.data;
  // 读不到 / 读失败：整块不渲染（设置页其余部分照常，与 web 同）
  if (view === undefined || computer.isError) return null;

  const banned = view.bannedAt !== null;
  const statusLabel = banned
    ? t`Turned off`
    : view.status === "none"
      ? t`Not set up`
      : view.status === "idle"
        ? t`Idle`
        : t`Running`;
  const stateSentence =
    view.status === "none"
      ? t`It starts the first time a bot needs it.`
      : view.status === "idle"
        ? t`It sleeps when idle.`
        : t`It’s running now.`;
  const resetAt =
    view.lastResetAt === null
      ? null
      : i18n.date(new Date(view.lastResetAt), { dateStyle: "medium", timeStyle: "short" });
  const resetBy =
    view.lastResetBy === null
      ? null
      : view.lastResetBy === "mobile"
        ? t`mobile`
        : view.lastResetBy === "desktop"
          ? t`desktop`
          : t`web`;
  const bannedAt =
    view.bannedAt === null ? null : i18n.date(new Date(view.bannedAt), { dateStyle: "medium" });

  // 封禁：原因 + 文件保留 + 申诉出口，整段用警示色；否则「共用一台 + 当前状态 + 最近一次重置」
  const note =
    bannedAt === null
      ? [
          t`A private machine your bots share to run scripts and keep files.`,
          stateSentence,
          resetAt === null || resetBy === null
            ? null
            : i18n._(
                msg({
                  message: `Last reset ${ph({ when: resetAt })} from ${ph({ by: resetBy })}.`,
                }),
              ),
        ]
          .filter((part): part is string => part !== null)
          .join(" ")
      : i18n._(
          msg({
            message: `We turned it off on ${ph({ when: bannedAt })} after activity that broke our usage rules. Your bots can still chat and trade, and your files are kept. Contact support if you think this is a mistake.`,
          }),
        );

  // 没有电脑 / 已停用都没有可重置的东西：重置行整个不出（稿里 cpCanReset）
  const canReset = !banned && view.status !== "none";
  const resetComputer = () => {
    if (reset.isPending) return;
    confirmDestructive({
      title: t`Reset your computer?`,
      message: t`This wipes its scripts, data and installed packages. Files your bots already shared in chat stay. If a bot is running something now, that step stops.`,
      confirmLabel: t`Reset computer`,
      onConfirm: () =>
        reset.mutate(undefined, {
          onSuccess: () => notify(t`Computer reset.`, "success"),
          onError: () => notify(t`Couldn’t reset the computer. Please try again.`, "error"),
        }),
    });
  };

  return (
    <View>
      <SettingsGroup caption={t`Computer`}>
        <SettingsRow
          testID="bot-settings-computer-status"
          label={t`Status`}
          value={statusLabel}
          trailingDot={banned}
          last={!canReset}
        />
        {canReset && (
          <SettingsRow
            testID="bot-settings-computer-reset"
            label={t`Reset computer`}
            destructive
            accessibilityRole="button"
            onPress={resetComputer}
          />
        )}
      </SettingsGroup>
      {/* 注释自己画：封禁要警示色，而 SettingsGroup 的 footer 只有一种语气（不为一处改原语 / 动设计稿契约） */}
      <Text
        testID="bot-settings-computer-note"
        className={`mt-[7px] px-gutter text-label ${banned ? "text-warning" : "text-text-3"}`}
      >
        {note}
      </Text>
    </View>
  );
}
