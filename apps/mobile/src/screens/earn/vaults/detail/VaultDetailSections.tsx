// Vault 详情的头部与 2×2 统计格（SIGLA-1425，照设计稿 screen-vault-detail.jsx）：
// 身份头（名称 · Protocol/User · Led by · Nd old）+ TVL / Past Month Return / Your Deposits / All-time Earned。
// 信息卡四页在 `VaultInfoCard.tsx`。判定与格式化全走 `@sigla/vaults/shell` 的 `vaultDetailViewOf`，本件不碰金融算术。
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { isValidAddress } from "@sigla/shared-kernel";
import { useHideBalances } from "@sigla/trade-settings";
import type { VaultDetail } from "@sigla/vaults";
import { vaultDetailViewOf } from "@sigla/vaults/shell";

import { maskBalance } from "../../../../platform/format/maskPnl";
import { trendTone } from "../../../../platform/format/signedTone";
import { useOpenTrader } from "../../../../platform/navigation/useOpenTrader";
import { Coin, Stat, Tag } from "../../../../ui";

const EMPTY_VALUE = "—";

const APR_TAG_TONE = { positive: "up", negative: "down", neutral: "neutral" } as const;

export function VaultIdentity({ detail }: { readonly detail: VaultDetail }) {
  const { t } = useLingui();
  const router = useRouter();
  const openTrader = useOpenTrader();
  const view = vaultDetailViewOf(detail);
  const parentAddress = detail.parentVaultAddress;
  const leader = detail.leader;
  const caption = (
    <Text
      testID="vault-detail-leader-caption"
      numberOfLines={1}
      className="font-normal shrink text-label tabular-nums text-muted-foreground"
    >
      <Trans>Led by</Trans> {view.text.leader}
      {detail.ageDays === null ? null : (
        <>
          {" · "}
          <Trans>{detail.ageDays}d old</Trans>
        </>
      )}
    </Text>
  );
  return (
    <View className="mb-4 flex-row items-center gap-3">
      <Coin sym={detail.symbol} size={48} />
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="text-headline font-bold text-foreground">
          {detail.name}
        </Text>
        <View className="mt-1 flex-row items-center gap-1.5">
          {detail.relationship !== "child" && (
            <Tag tone={detail.kind === "protocol" ? "accent" : "neutral"}>
              {detail.kind === "protocol" ? t`Protocol Vault` : t`User Vault`}
            </Tag>
          )}
          {detail.relationship === "child" && parentAddress !== null ? (
            // child 的 leader 就是 parent vault 地址：点回父金库，不走交易员页。
            <IdentityCaptionLink
              testID="vault-detail-parent"
              accessibilityLabel={parentAddress}
              onPress={() => router.navigate(`/vault/${parentAddress}`)}
            >
              {caption}
            </IdentityCaptionLink>
          ) : isValidAddress(leader) ? (
            // leader 也是交易员：点开他的交易员页（SIGLA-2103），地址本身不复制。
            <IdentityCaptionLink
              testID="vault-detail-leader"
              accessibilityLabel={leader}
              onPress={() => openTrader({ address: leader })}
            >
              {caption}
            </IdentityCaptionLink>
          ) : (
            caption
          )}
        </View>
      </View>
    </View>
  );
}

/** 身份头副行的整行可点壳（parent vault / leader 两种目标共用同一套触摸与无障碍契约）。 */
function IdentityCaptionLink({
  testID,
  accessibilityLabel,
  onPress,
  children,
}: {
  readonly testID: string;
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="link"
      accessibilityLabel={accessibilityLabel}
      className="min-h-11 min-w-0 flex-1 justify-center"
      onPress={onPress}
    >
      {children}
    </Pressable>
  );
}

/** 2×2：TVL / Past Month Return / Your Deposits / All-time Earned（持仓判据是 vault equities，无持仓印 em dash）。 */
export function VaultStatGrid({
  detail,
  hasPosition,
}: {
  readonly detail: VaultDetail;
  readonly hasPosition: boolean;
}) {
  const { t } = useLingui();
  const hideBalances = useHideBalances();
  const view = vaultDetailViewOf(detail);
  const isChild = detail.relationship === "child";
  const aprTone = view.aprTone;
  // 遮罩态落主文字色（不带方向）；无持仓印 `—` 走 neutral 弱化。
  const earnedTone = hideBalances
    ? undefined
    : hasPosition
      ? trendTone(view.allTimePnl.tone)
      : "neutral";
  return (
    <View className="mb-3 gap-2">
      <View className="flex-row gap-2">
        <Stat
          variant="card"
          size="lg"
          className="min-w-0 flex-1"
          label={t`TVL`}
          value={view.text.tvlCompact ?? "--"}
          testID="vault-stat-tvl"
        />
        <Stat
          variant="card"
          size="lg"
          className="min-w-0 flex-1"
          label={t`Past Month Return`}
          value={isChild ? "-" : view.text.apr}
          tone={isChild ? "neutral" : trendTone(aprTone)}
          trailing={isChild ? undefined : <Tag tone={APR_TAG_TONE[aprTone]}>{t`APR`}</Tag>}
          testID="vault-stat-apr"
        />
      </View>
      <View className="flex-row gap-2">
        <Stat
          variant="card"
          size="lg"
          className="min-w-0 flex-1"
          label={t`Your Deposits`}
          value={hasPosition ? maskBalance(view.text.yourDeposit, hideBalances) : EMPTY_VALUE}
          testID="vault-stat-deposits"
        />
        <Stat
          variant="card"
          size="lg"
          className="min-w-0 flex-1"
          label={t`All-time Earned`}
          value={hasPosition ? maskBalance(view.allTimePnl.text, hideBalances) : EMPTY_VALUE}
          tone={earnedTone}
          testID="vault-stat-earned"
        />
      </View>
    </View>
  );
}
