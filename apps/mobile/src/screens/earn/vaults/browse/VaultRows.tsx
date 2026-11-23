// Vaults 列表的分区头与卡片行（稿 explore-vaults.jsx `MvSection` / `MvVaultRow`）。
// 行（SIGLA-1422 去头像）：名称（自己领投的标 Leader）· leader 短地址 · age · 有存款时 Your deposit；右侧 snapshot
// sparkline + APR（涨跌色）· TVL 紧凑档。数值格式化与分类走 `@sigla/vaults/shell` 的行投影 `vaultDiscoveryRowOf`。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type {
  VaultAprTone,
  VaultDiscoveryItem,
  VaultPortfolioRange,
  VaultSortState,
} from "@sigla/vaults";
import { vaultDiscoveryRowOf } from "@sigla/vaults/shell";

import { trendTone } from "../../../../platform/format/signedTone";
import type { ThemePalette } from "../../../../platform/theme/palette";
import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { SignedText, SortControl, Sparkline, Tag } from "../../../../ui";
import { useVaultFilterLabels, useVaultSortLabels } from "./vaultCopy";

// 收 palette 而不是钉模块级常量——Sparkline 的 stroke 是 imperative 色，主题切换必须跟着重算。
// 稿：APR ≥ 0 用涨色，< 0 用跌色。
function sparklineColor(tone: VaultAprTone, colors: ThemePalette): string {
  return tone === "negative" ? colors.short : colors.long;
}

/** snapshot（string[]）→ number[] 喂图（渲染几何，非金融算术）。 */
function toSeries(snapshot: readonly string[]): number[] {
  return snapshot.map(Number);
}

export function VaultSectionHeader({
  kind,
  sort,
  onOpenSort,
  onFlipDirection,
}: {
  readonly kind: "protocol" | "user";
  readonly sort: VaultSortState;
  /** 点排序列名：开 ChoiceSheet 换列。 */
  readonly onOpenSort: () => void;
  /** 点方向箭头：同列翻转升降序（稿 `MvSection` 的 onSort）。 */
  readonly onFlipDirection: () => void;
}) {
  const { t } = useLingui();
  const sortLabels = useVaultSortLabels();
  return (
    <View testID={`vault-section-${kind}`} className="px-1 pb-1 pt-2">
      <Text accessibilityRole="header" className="pb-2 text-title font-bold text-foreground">
        {kind === "protocol" ? t`Protocol Vaults` : t`User Vaults`}
      </Text>
      <View className="flex-row items-center">
        <Text className="flex-1 text-caption text-text-3">{t`Vault · Leader · Age`}</Text>
        <Text className="w-[60px] text-center text-caption text-text-3">{t`Snapshot`}</Text>
        <SortControl
          testID={`vault-sort-${kind}`}
          label={sortLabels[sort.key]}
          direction={sort.direction}
          onPressLabel={onOpenSort}
          onToggleDirection={onFlipDirection}
          className="w-[82px] justify-end"
        />
      </View>
    </View>
  );
}

export function VaultRow({
  vault,
  range,
  viewerAddress,
  first,
  onPress,
}: {
  readonly vault: VaultDiscoveryItem;
  readonly range: VaultPortfolioRange;
  readonly viewerAddress: string | undefined;
  readonly first: boolean;
  readonly onPress: () => void;
}) {
  const colors = useThemeColors();
  const { t, i18n } = useLingui();
  const filterLabels = useVaultFilterLabels();
  const row = vaultDiscoveryRowOf(vault, range, viewerAddress);
  const series = toSeries(row.snapshotValues);
  const leaderLabel = row.isViewerLeader ? t`You` : row.text.leader;
  return (
    <Pressable
      testID={`vault-row-${vault.id}`}
      accessibilityRole="link"
      onPress={onPress}
      className={`flex-row items-center gap-[11px] px-1 py-[11px] ${first ? "" : "border-t border-hair"}`}
    >
      <View className="min-w-0 flex-1">
        <View className="flex-row items-center gap-1.5">
          <Text numberOfLines={1} className="shrink text-body font-bold text-foreground">
            {vault.name}
          </Text>
          {row.isLeading && <Tag tone="accent">{t`Leader`}</Tag>}
          {vault.status === "closed" && <Tag>{filterLabels.closed}</Tag>}
        </View>
        <Text numberOfLines={1} className="mt-0.5 font-mono text-label text-muted-foreground">
          {i18n._(
            msg({
              message: `${ph({ leader: leaderLabel })} · ${ph({ age: vault.ageDays })}d`,
            }),
          )}
        </Text>
        {row.hasDeposit && (
          <Text
            testID={`vault-row-deposit-${vault.id}`}
            numberOfLines={1}
            className="mt-0.5 font-mono text-label text-primary"
          >
            {i18n._(
              msg({
                message: `Your deposit ${ph({ amount: row.text.yourDeposit })}`,
              }),
            )}
          </Text>
        )}
      </View>
      <View className="w-[60px] items-center">
        {series.length > 0 ? (
          <Sparkline
            values={series}
            color={sparklineColor(row.snapshotTone, colors)}
            width={56}
            height={26}
          />
        ) : (
          <View testID={`vault-row-performance-empty-${vault.id}`} className="h-[26px] w-[56px]" />
        )}
      </View>
      <View className="w-[82px] items-end">
        <SignedText
          testID={`vault-row-apr-${vault.id}`}
          mono
          tone={trendTone(row.aprTone)}
          text={row.text.apr}
        />
        <Text
          testID={`vault-row-tvl-${vault.id}`}
          className="mt-0.5 font-mono text-label text-muted-foreground"
        >
          {row.text.tvlCompact}
        </Text>
      </View>
    </Pressable>
  );
}
