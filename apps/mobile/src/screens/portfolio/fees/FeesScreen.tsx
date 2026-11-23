// Fees overlay 屏（SIGLA-788，设计稿 screen-fees.jsx「Fees & Volume」）—— 替换 coming soon 占位。
//
// 数据全走 `@sigla/perps` 包根已发布的两个投影：`projectUserFeeOverview`（perps / spot 生效费率 + 14D 滚动量）
// 与 `projectDailyUserVolumeHistory`（最近 14 个已结束 UTC 日），经 Portfolio Performance 区 14D Volume 行同一份读
// `useVolumeHistoryRead`（同一条 HL `userFees` 查询，同 query key 命中缓存）；本屏只装配与格式化。
//
// 版式：一条 FlashList 装整页——列表头 = 费率卡（Perps / Spot 切换）+ 14D Volume 卡 + Volume History 列头；
// 数据 = 单日行（与 Volume History sheet 同一份行件）；空位 = loading / error+Retry / 空态；列表尾 = 脚注。
//
// 档位内容（SIGLA-1158）：原价划线 · 档位 Tag + 升档进度 · Discounts applied · Perp fee schedule 表，
// 数据来自同一份读里的 `tiers`（`projectUserFeeTiers`，HL `userFees.feeSchedule` 的投影）——壳里不抄档位表，
// 响应没带 `feeSchedule` 时这几块整块不渲染（不画假 0）。费率卡的生效费率 = HL `userFees` 已含 staking 折扣、
// referral 折扣由 ACL 叠加，划线价 = 当前档折扣前牌价。
// 身份：费率是账户数据，走 `AuthGate` 三分支——未定出骨架、访客出「连接钱包」CTA、已登录带地址读。
// 隐私（ADR-0137）：14D Volume 是用户自己的成交额 ⇒ 遮罩；费率不是余额，不遮。
import { useState } from "react";
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { DailyUserVolumeHistory, UserFeeRates } from "@sigla/perps";
import type { Address } from "@sigla/shared-kernel";
import { useHideBalances } from "@sigla/trade-settings";

import { AuthGate } from "../../../platform/auth/AuthGate";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { useAccountGate } from "../../../platform/trading-write-intent/accountGate";
import {
  Button,
  Card,
  Divider,
  FlashList,
  Header,
  Screen,
  Segmented,
  Skeleton,
  toneClass,
} from "../../../ui";
import { formatAccountFeeRate } from "../feeRateDisplay";
import { formatRollingVolume } from "../rollingVolumeDisplay";
import { useVolumeHistoryRead, type VolumeHistoryRead } from "../useVolumeHistoryRead";
import {
  VolumeHistoryColumnHeader,
  VolumeHistoryFootnote,
  VolumeHistoryPlaceholder,
  VolumeHistoryRow,
} from "../volumeHistoryRows";
import {
  CurrentTierTag,
  DiscountsApplied,
  ListRateLine,
  PerpFeeSchedule,
  TierUpgradeProgress,
} from "./FeeTierSections";

type FeeMarket = "perps" | "spot";

const NO_ROWS: ReadonlyArray<DailyUserVolumeHistory> = [];

function FeeRateValue({
  testID,
  read,
  rate,
  tone,
}: {
  testID: string;
  read: VolumeHistoryRead;
  rate: string | undefined;
  /** maker 费率染涨色（返佣口径）；taker 不着色。 */
  tone?: "long";
}) {
  if (read.kind === "loading") {
    return (
      <Skeleton
        testID={`${testID}-loading`}
        className="mt-1 w-24 rounded-xs"
        matchText="text-headline"
      />
    );
  }
  return (
    <Text
      testID={testID}
      className={`mt-1 text-headline font-bold tabular-nums ${toneClass(tone)}`}
    >
      {read.kind === "ready" ? formatAccountFeeRate(rate) : "—"}
    </Text>
  );
}

function FeeRatesCard({ read }: { read: VolumeHistoryRead }) {
  const { t } = useLingui();
  const [market, setMarket] = useState<FeeMarket>("perps");
  const rates: UserFeeRates | undefined =
    read.kind === "ready" ? (market === "perps" ? read.perps : read.spot) : undefined;
  const listRates =
    read.kind === "ready"
      ? read.tiers?.listRates?.[market === "perps" ? "perps" : "spot"]
      : undefined;
  const label = "text-caption text-text-3";

  return (
    <Card testID="fees-rates-card">
      <Segmented
        testID="fees-market"
        value={market}
        onChange={(value) => setMarket(value === "spot" ? "spot" : "perps")}
        options={[
          { value: "perps", label: t`Perps` },
          { value: "spot", label: t`Spot` },
        ]}
      />
      <View className="mt-4 flex-row">
        <View className="flex-1">
          <Text className={label}>{t`Your taker fee`}</Text>
          <FeeRateValue testID="fees-taker-rate" read={read} rate={rates?.takerRate} />
          <ListRateLine
            testID="fees-taker-list-rate"
            effective={rates?.takerRate}
            list={listRates?.takerRate}
          />
        </View>
        <Divider orientation="vertical" />
        <View className="flex-1 pl-4">
          <Text className={label}>{t`Your maker fee`}</Text>
          <FeeRateValue testID="fees-maker-rate" read={read} rate={rates?.makerRate} tone="long" />
          <ListRateLine
            testID="fees-maker-list-rate"
            effective={rates?.makerRate}
            list={listRates?.makerRate}
          />
        </View>
      </View>
    </Card>
  );
}

function RollingVolumeCard({ read }: { read: VolumeHistoryRead }) {
  const { t } = useLingui();
  const hideBalances = useHideBalances();
  const volume = formatRollingVolume(
    read.kind === "ready" ? read.rollingVolumeUsdc : undefined,
    hideBalances,
  );

  const tiers = read.kind === "ready" ? read.tiers : undefined;

  return (
    <Card testID="fees-volume-card" className="mt-3.5">
      <View className="flex-row items-start justify-between">
        <View>
          <Text className="text-body font-bold text-foreground">{t`14D Volume`}</Text>
          {read.kind === "loading" ? (
            <Skeleton
              testID="fees-14d-volume-loading"
              className="mt-[3px] w-24 rounded-xs"
              matchText="text-display-sm"
            />
          ) : (
            <Text
              testID="fees-14d-volume"
              className={`mt-[3px] text-display-sm font-bold tabular-nums ${read.kind === "error" ? "text-text-3" : "text-foreground"}`}
            >
              {read.kind === "error" ? t`Unavailable` : volume}
            </Text>
          )}
        </View>
        <CurrentTierTag tiers={tiers} />
      </View>
      <TierUpgradeProgress tiers={tiers} />
    </Card>
  );
}

/** 纯呈现：只认读契约，不认数据来源（单测直接喂 read）。 */
export function FeesView({ read }: { read: VolumeHistoryRead }) {
  const { t } = useLingui();
  const hideBalances = useHideBalances();

  return (
    <FlashList
      testID="fees-screen-list"
      data={read.kind === "ready" ? read.history : NO_ROWS}
      keyExtractor={(row) => row.date}
      renderItem={({ item }) => <VolumeHistoryRow row={item} hideBalances={hideBalances} />}
      ListHeaderComponent={
        <View>
          <FeeRatesCard read={read} />
          <RollingVolumeCard read={read} />
          {read.kind === "ready" && read.tiers !== undefined && (
            <>
              <DiscountsApplied tiers={read.tiers} />
              <PerpFeeSchedule tiers={read.tiers} />
            </>
          )}
          <Text className="mb-2 mt-5 text-body font-semibold text-text-3">{t`Volume History`}</Text>
          <VolumeHistoryColumnHeader />
        </View>
      }
      ListEmptyComponent={<VolumeHistoryPlaceholder read={read} />}
      ListFooterComponent={<VolumeHistoryFootnote />}
      contentContainerClassName="px-gutter pb-10 pt-1.5"
    />
  );
}

function AuthedFees({ address }: { address: Address }) {
  return <FeesView read={useVolumeHistoryRead(address, useScreenDemand())} />;
}

function GuestFees() {
  const { t } = useLingui();
  const { requestLogin } = useAccountGate();
  return (
    <View testID="fees-guest" className="flex-1 items-center justify-center gap-4 px-8">
      <Text className="text-center text-body font-normal leading-5 text-muted-foreground">
        {t`Connect a wallet to see your fee rates and trading volume.`}
      </Text>
      <Button testID="fees-connect" size="regular" onPress={() => void requestLogin()}>
        {t`Connect wallet`}
      </Button>
    </View>
  );
}

const PENDING_READ: VolumeHistoryRead = { kind: "loading" };

export function FeesScreen() {
  const { t } = useLingui();
  return (
    <Screen surface="grouped" testID="fees-screen">
      <Header title={t`Fees & Volume`} border={false} />
      <AuthGate
        pending={<FeesView read={PENDING_READ} />}
        guest={<GuestFees />}
        authed={(address) => <AuthedFees address={address} />}
      />
    </Screen>
  );
}
