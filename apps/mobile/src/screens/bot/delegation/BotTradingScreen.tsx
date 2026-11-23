// Bot › Trading（设置重构 v2，SIGLA-2072，稿 `mobile-bot-trading`，替代原 Bot settings 里的授权卡 + 限额区）——overlay `/bot-trading`。
// 链上授权的开 / 续 / 撤 + Trading limits 入口。所有者名下全部 bot 共用一把 HL `sigla-bot` 委托 key（SIGLA-1828 / 1829，ADR-0188 §2.4 步骤 7）：
// 未授权 ⇒「Allow bots to trade」：向所有者 DO 取签发请求 → 本机金库验 attestation → 原生确认面 → 只签不发 → 交回 DO 提交。
// 已授权 ⇒ 到期日；剩不到 14 天才出现「Renew」（换 key，`renewalWindow`）；「Turn off」服务端当场销毁 key，再签链上顶替。
// 已停用但链上顶替还没收口 ⇒「Finish turning off」再签一次同一份撤销请求。暂停不在这页（归 Bot 设置状态卡）。
import { ScrollView, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { shortenAddress, type Address } from "@sigla/shared-kernel";
import {
  useActivateDelegation,
  useDelegations,
  useRevokeDelegation,
  useTradingPolicy,
} from "@sigla/trade-execution";
import { currentDelegation } from "@sigla/trade-execution/shell";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import {
  FieldError,
  Header,
  LoadingPanel,
  Screen,
  SettingsGroup,
  SettingsRow,
  useConfirmDestructive,
} from "../../../ui";
import { BotStatusCard, type BotStatusAction } from "../BotStatusCard";
import { useBotOwnerSession } from "../useBotOwnerSession";
import { delegationFailureOf, type DelegationFailure } from "./delegationFailure";
import { renewalDaysLeft } from "./renewalWindow";
import { botDelegationSigner } from "./signBotDelegation";

export function BotTradingScreen() {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const demand = useScreenDemand();
  const session = useBotOwnerSession();
  const confirmDestructive = useConfirmDestructive();
  const delegations = useDelegations(session, demand);
  const policy = useTradingPolicy(session, demand).data;
  const sign = botDelegationSigner(session?.walletAddress ?? "");
  const activate = useActivateDelegation(session, sign);
  const revoke = useRevokeDelegation(session, sign);

  const body = (() => {
    if (session == null || delegations.data === undefined) return <LoadingPanel fill />;
    // 「现在」取这份视图拉到的时刻（纯）：服务端 GET 前已巡检过期，客户端只兜底「拉到之后才过期」
    const nowMs = delegations.dataUpdatedAt;
    const current = currentDelegation(delegations.data.delegations, "hl", nowMs);
    const active = current.phase === "active";
    const confirming = current.phase === "confirming";
    const canRevoke = active || confirming;
    const finishTurningOff = !canRevoke && current.turningOff;
    const daysLeft = renewalDaysLeft(current, nowMs);
    const until =
      active && current.delegation !== null
        ? i18n.date(new Date(current.delegation.validUntil), { dateStyle: "medium" })
        : null;
    const busy = activate.isPending || revoke.isPending;
    const waiting = t`Waiting for confirmation…`;
    const run = (mutate: () => void) => () => {
      if (!busy) mutate();
    };

    // 上一次失败只在还能重试时显示：激活 / 续期失败后重拉到 confirming 就不再挂旧错误；停用失败只在还能再点停用时挂
    const activateFailure = confirming ? null : delegationFailureOf(activate.error);
    const revokeFailure = canRevoke || finishTurningOff ? delegationFailureOf(revoke.error) : null;
    const persistedReason =
      current.phase === "none" ? current.delegation?.lastSubmitFailure?.reason : undefined;
    const persisted: DelegationFailure | null =
      persistedReason === "agent_limit_reached"
        ? "agentLimit"
        : persistedReason === "rejected"
          ? "unknown"
          : null;
    // 名额满以视图为准（手机批准之后 HL 才拒绝，这次 mutation 已经成功）。其它拒绝沿用重试文案。
    const failure =
      persisted === "agentLimit" ? "agentLimit" : (revokeFailure ?? activateFailure ?? persisted);
    const failureText: Record<DelegationFailure, string> = {
      policy: t`This request couldn’t be verified, so nothing was signed. Try again, or update Sigla if it keeps happening.`,
      authentication: t`Couldn’t confirm it’s you, so nothing was signed. Try again.`,
      unfunded: t`Deposit to this account first, then try again.`,
      expired: t`That request expired. Try again.`,
      confirming: t`Hyperliquid hasn’t confirmed yet. Check back in a moment.`,
      busy: t`Hyperliquid is still finishing a previous change. Try again in a minute.`,
      agentLimit: t`Hyperliquid has no free agent slot for this account. Log out a computer in Devices to free one.`,
      unknown:
        revokeFailure !== null
          ? t`Couldn’t turn off trading. Check your connection and try again.`
          : active
            ? t`Couldn’t renew. Check your connection and try again.`
            : t`Couldn’t turn on trading. Check your connection and try again.`,
    };

    let card: {
      icon: "lock-closed-outline" | "shield-checkmark-outline" | "time-outline";
      tone: "neutral" | "long" | "warning";
      title: string;
      sub: string;
      action?: BotStatusAction;
    };
    if (confirming) {
      card = {
        icon: "time-outline",
        tone: "warning",
        title: t`Confirming…`,
        sub: t`Waiting for Hyperliquid to confirm.`,
      };
    } else if (daysLeft !== undefined) {
      card = {
        icon: "time-outline",
        tone: "warning",
        title: daysLeft === 1 ? t`Expires in 1 day` : t({ message: `Expires in ${daysLeft} days` }),
        sub: t`Renew to keep your bots trading.`,
        action: {
          label: activate.isPending ? waiting : t`Renew for 90 days`,
          variant: "primary",
          onPress: run(() => activate.mutate()),
          testID: "bot-trading-renew",
        },
      };
    } else if (until !== null) {
      card = {
        icon: "shield-checkmark-outline",
        tone: "long",
        title: t`Bot trading is on`,
        sub: t({ message: `Until ${until}` }),
      };
    } else {
      card = {
        icon: "lock-closed-outline",
        tone: "neutral",
        title: t`Bot trading is off`,
        sub: t`Bots can read and suggest, but not place orders.`,
        action: finishTurningOff
          ? {
              label: revoke.isPending ? waiting : t`Finish turning off`,
              variant: "secondary",
              onPress: run(() => revoke.mutate()),
              testID: "bot-trading-finish-revoke",
            }
          : {
              label: activate.isPending ? waiting : t`Allow bots to trade`,
              variant: "primary",
              onPress: run(() => activate.mutate()),
              testID: "bot-trading-activate",
            },
      };
    }
    const turnOff = () =>
      confirmDestructive({
        message: t`Your bots stop trading right away. Then confirm on the next screen to remove their access on Hyperliquid.`,
        confirmLabel: t`Turn off`,
        onConfirm: () => revoke.mutate(),
      });
    const address = session.walletAddress as Address;

    return (
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-[24px] px-gutter pb-10 pt-[12px]"
      >
        <View className="gap-[7px]">
          <BotStatusCard testID="bot-trading-status" {...card} />
          <Text className="px-gutter text-label text-text-3">
            {t({
              message: `Lets your bots place and manage orders on Hyperliquid for ${shortenAddress(address)}. They can’t withdraw or transfer funds. Lasts up to 90 days.`,
            })}
          </Text>
          {failure !== null && (
            <FieldError testID="bot-trading-error">{failureText[failure]}</FieldError>
          )}
        </View>
        {canRevoke && (
          <>
            <SettingsGroup
              footer={t`Shared by all your bots. Within limits, orders go through right away; anything else waits for you.`}
            >
              <SettingsRow
                testID="bot-trading-limits"
                label={t`Trading limits`}
                {...(policy === undefined
                  ? {}
                  : {
                      value:
                        policy.policy.mode === "auto" ? t`Auto within limits` : t`Confirm each`,
                    })}
                chevron
                accessibilityRole="button"
                onPress={() => router.push("/bot-trading-policy")}
              />
            </SettingsGroup>
            <SettingsGroup
              footer={t`Removes your bots’ access on Hyperliquid. You’ll confirm on the next screen. To stop bots for a moment, pause them on the Bot page.`}
            >
              <SettingsRow
                testID="bot-trading-revoke"
                label={revoke.isPending ? waiting : t`Turn off bot trading`}
                destructive={!revoke.isPending}
                accessibilityRole="button"
                accessibilityState={{ disabled: busy }}
                onPress={() => {
                  if (!busy) turnOff();
                }}
              />
            </SettingsGroup>
          </>
        )}
      </ScrollView>
    );
  })();

  return (
    <Screen surface="grouped" underHeader testID="bot-trading-screen">
      <Header title={t`Trading`} border={false} />
      {body}
    </Screen>
  );
}
