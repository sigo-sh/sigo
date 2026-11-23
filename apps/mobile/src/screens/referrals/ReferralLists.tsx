// Referrals 屏两页签的行列表（SIGLA-1390）。web 是带排序列头的表；单列卡片行按读模型默认排序
// （`DEFAULT_*_ROW_SORT`，由容器排好传入），不开排序控件（超出本票 AC，web 排序是表头交互）。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { LegacyRewardRow, ReferralRow } from "@sigla/referrals";
import { formatDateTime, formatOfficialUsd } from "@sigla/shared-kernel";

import { Card, Row } from "../../ui";

function EmptyText({ testID, children }: { readonly testID: string; readonly children: string }) {
  return (
    <Text testID={testID} className="font-normal py-10 text-center text-body text-muted-foreground">
      {children}
    </Text>
  );
}

export function ReferralRowCards({ rows }: { readonly rows: readonly ReferralRow[] }) {
  const { t, i18n } = useLingui();
  if (rows.length === 0)
    return <EmptyText testID="referrals-empty">{t`No referrals yet`}</EmptyText>;
  return (
    <View className="gap-2">
      {rows.map((row) => (
        <Card key={row.user} pad="md" testID={`referral-row-${row.user}`}>
          <Text selectable className="font-mono text-label text-foreground">
            {row.user}
          </Text>
          <Row label={t`Date Joined`} value={formatDateTime(row.timeJoinedMs, i18n.locale)} />
          <Row label={t`Total Volume`} value={formatOfficialUsd(row.cumVlm)} />
          <Row label={t`Fees Paid`} value={formatOfficialUsd(row.feesPaid)} />
          <Row label={t`Your Rewards`} value={formatOfficialUsd(row.yourRewards)} />
        </Card>
      ))}
    </View>
  );
}

export function LegacyRewardCards({ rows }: { readonly rows: readonly LegacyRewardRow[] }) {
  const { t, i18n } = useLingui();
  if (rows.length === 0) {
    return <EmptyText testID="legacy-empty">{t`No rewards earned yet`}</EmptyText>;
  }
  return (
    <View className="gap-2">
      {rows.map((row, index) => (
        <Card key={`${row.timeMs}-${index}`} pad="md">
          <Row size="sm" label={t`Date`} value={formatDateTime(row.timeMs, i18n.locale)} />
          <Row size="sm" label={t`Your Volume`} value={formatOfficialUsd(row.yourVolume)} />
          <Row
            size="sm"
            label={t`Your Referral Volume`}
            value={formatOfficialUsd(row.yourReferralVolume)}
          />
          <Row
            size="sm"
            label={t`Total Rewards Earned`}
            value={formatOfficialUsd(row.totalRewardsEarned)}
          />
        </Card>
      ))}
    </View>
  );
}
