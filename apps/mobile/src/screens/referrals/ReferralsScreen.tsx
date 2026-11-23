// Referrals overlay 屏（SIGLA-1390，ADR-0172）—— 同 web `/referrals` 的单列版：三统计卡、
// `Referrals` / `Legacy Reward History` 两页签、Enter Code / Create Code / Claim Rewards 三入口。
// 只消费 `@sigla/referrals` `.` 门已发布的读模型与写动作，不在壳里重算派生。
// 三入口的门：Enter / Create 先过 `useTradingWriteEntryAction`（登录 / Enable Trading 门没开时先拉起对应流程，
// 门开了才开 sheet）；两张 sheet 由本屏自持一只原生 sheet（ADR-0233，SIGLA-1917，主体 = 哪一张 + 开那一刻的快照）；
// Claim 直接是写动作（官方 Claimable=$0 仍可点，HL 拒绝时透传 toast，Sigla 对齐不预拦）。
import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useTradingWriteEntryAction } from "@sigla/account";
import {
  useClaimRewardsAction,
  useReferral,
  useReferralTables,
  type EnterCodeAvailability,
  type ReferrerState,
} from "@sigla/referrals";
import { formatOfficialUsd, type Address } from "@sigla/shared-kernel";
import { useRefreshSpotAccount } from "@sigla/spot";

import { AuthGate } from "../../platform/auth/AuthGate";
import { notify } from "../../platform/feedback/feedback";
import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { useAccountGate } from "../../platform/trading-write-intent/accountGate";
import {
  Button,
  ErrorCard,
  Header,
  LineTabs,
  Screen,
  Sheet,
  Skeleton,
  Stat,
  useSheetWith,
} from "../../ui";
import { CreateCodeSheet } from "./CreateCodeSheet";
import { EnterCodeSheet } from "./EnterCodeSheet";
import { LegacyRewardCards, ReferralRowCards } from "./ReferralLists";

type ReferralTab = "referrals" | "legacy";

/** 本屏 sheet 的主体：开的是哪一张 + 开那一刻的读模型快照（body 开着时以活数据为准）。 */
type ReferralSheetSubject =
  | { readonly kind: "enter"; readonly initial: EnterCodeAvailability }
  | { readonly kind: "create"; readonly initial: ReferrerState };

const NO_VALUE = "--";

function AuthedReferrals({ address }: { readonly address: Address }) {
  const { t } = useLingui();
  const [tab, setTab] = useState<ReferralTab>("referrals");
  const referral = useReferral(address, useScreenDemand());
  const entryAction = useTradingWriteEntryAction();
  const claimAction = useClaimRewardsAction({
    refreshSpotBalances: useRefreshSpotAccount(address),
  });

  const overview = referral.data;
  // 移动端不提供表头排序：两张表恒为官方默认排序。
  const { sortedRows, sortedLegacyRows } = useReferralTables(overview);

  const codeSheet = useSheetWith<ReferralSheetSubject>();
  // 门 sheet（登录 / Enable Trading）在 `run()` 结算时已离场，再呈现本屏 sheet。
  const openEnter = async () => {
    if (overview === undefined) return;
    const outcome = await entryAction.run();
    if (outcome.ran) void codeSheet.present({ kind: "enter", initial: overview.enterCode });
  };
  const openCreate = async () => {
    if (overview === undefined) return;
    const outcome = await entryAction.run();
    if (outcome.ran) void codeSheet.present({ kind: "create", initial: overview.state });
  };
  const codeSheetBody = (subject: ReferralSheetSubject) =>
    subject.kind === "enter" ? (
      <EnterCodeSheet initial={subject.initial} onDone={() => codeSheet.controller.confirm()} />
    ) : (
      <CreateCodeSheet initial={subject.initial} onDone={() => codeSheet.controller.confirm()} />
    );

  const claim = async () => {
    try {
      const outcome = await claimAction.run();
      // ran:false = 门没开（已拉起对应流程）或确认后换代，没提交，不报成功。
      if (!outcome.ran) return;
      if (outcome.result.status === "success") notify(t`Rewards claimed`, "success");
      else notify(outcome.result.error, "error");
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), "error");
    }
  };

  return (
    <>
      <ScrollView
        testID="referrals-screen-scroll"
        contentContainerClassName="gap-3 px-gutter pb-10 pt-2"
        keyboardShouldPersistTaps="handled"
      >
        <Text className="font-normal text-body text-muted-foreground">{t`Refer users to earn rewards.`}</Text>

        {referral.isPending && (
          <View testID="referrals-loading" className="gap-2">
            <Skeleton className="h-20 w-full rounded-card" />
          </View>
        )}
        {referral.isError && (
          <ErrorCard
            testID="referrals-error"
            variant="card"
            message={t`Referral data unavailable`}
            hint={t`Check your connection and try again.`}
            onRetry={() => void referral.refetch()}
          />
        )}

        <View className="flex-row gap-2">
          <View className="flex-1">
            <Button
              testID="referrals-enter-code"
              variant="secondary"
              size="regular"
              full
              disabled={entryAction.disabled || overview === undefined}
              onPress={() => void openEnter()}
            >
              {t`Enter Code`}
            </Button>
          </View>
          <View className="flex-1">
            <Button
              testID="referrals-create-code"
              variant="secondary"
              size="regular"
              full
              disabled={entryAction.disabled || overview === undefined}
              onPress={() => void openCreate()}
            >
              {t`Create Code`}
            </Button>
          </View>
        </View>
        <Button
          testID="referrals-claim-rewards"
          full
          disabled={claimAction.disabled}
          onPress={() => void claim()}
        >
          {claimAction.isPending ? t`Claiming…` : t`Claim Rewards`}
        </Button>

        <Stat
          variant="card"
          size="xl"
          mono
          testID="referrals-stat-traders"
          label={t`Traders Referred`}
          value={overview === undefined ? NO_VALUE : String(overview.stats.tradersReferred)}
        />
        <Stat
          variant="card"
          size="xl"
          mono
          testID="referrals-stat-earned"
          label={t`Rewards Earned`}
          value={
            overview === undefined ? NO_VALUE : formatOfficialUsd(overview.stats.rewardsEarned)
          }
        />
        <Stat
          variant="card"
          size="xl"
          mono
          testID="referrals-stat-claimable"
          label={t`Claimable Rewards`}
          value={
            overview === undefined ? NO_VALUE : formatOfficialUsd(overview.stats.claimableRewards)
          }
        />

        <LineTabs
          options={[
            { value: "referrals", label: t`Referrals` },
            { value: "legacy", label: t`Legacy Reward History` },
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === "referrals" ? (
          <ReferralRowCards rows={sortedRows} />
        ) : (
          <LegacyRewardCards rows={sortedLegacyRows} />
        )}
      </ScrollView>
      <Sheet controller={codeSheet.controller} testID="referrals-code-native-sheet">
        {codeSheet.subject !== null && codeSheetBody(codeSheet.subject)}
      </Sheet>
    </>
  );
}

function GuestReferrals() {
  const { t } = useLingui();
  const { requestLogin } = useAccountGate();
  return (
    <View testID="referrals-guest" className="flex-1 items-center justify-center gap-4 px-8">
      <Text className="font-normal text-center text-body text-muted-foreground">
        {t`Connect a wallet to view your referrals.`}
      </Text>
      <Button testID="referrals-connect" size="regular" onPress={() => void requestLogin()}>
        {t`Connect wallet`}
      </Button>
    </View>
  );
}

export function ReferralsScreen() {
  const { t } = useLingui();
  return (
    <Screen surface="grouped" testID="referrals-screen">
      <Header title={t`Referrals`} border={false} />
      <AuthGate
        pending={<View className="flex-1" />}
        guest={<GuestReferrals />}
        authed={(address) => <AuthedReferrals address={address} />}
      />
    </Screen>
  );
}
