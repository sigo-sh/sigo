// Explore › Vaults 列表（SIGLA-1050）—— 功能以 web `/vaults` 为准，UI 以设计稿 explore-vaults.jsx 为准。
// 规则全走 `@sigla/vaults`（SIGLA-1049 下沉）：过滤 / 排序 / TVL 汇总走 `/shell` 的 `vaultDiscoveryListOf`，
// 勾选与列头切换走偏好 hook 的动作；排序与过滤偏好、快照四档（含 24h）由壳注入 kv storage，重启后保持；
// 本屏只装配与渲染。
//
// 版式：一条 FlashList 装整页——列表头 = TVL 文本块 + 搜索 + 过滤 / 范围两个下拉；数据 = Protocol / User 两个分区
// （分区头带排序入口，两区共用一份排序态，同 web）。User 区「Load more」：每次多露一页（`VAULT_DISCOVERY_OPTIONS.pageSize`），
// 不提供每页条数选择（SIGLA-1418：Load more 按钮取代触底自动加载）。搜索 / 过滤 / 范围 / 排序任一变化都回到第一页，同 web。
// `maintainVisibleContentPosition` 关掉：排序与过滤会整体重排，锚定「上一屏首个可见行」没有意义（同 EarnTab）。
//
// 相对旧移动端独有项的删除（PRD 范围原则）：All / Protocol / User 三分类 → web 四过滤；Your Deposits /
// Available 两张汇总卡与 featured 卡 → 稿与 web 列表都只有 TVL（各行的 Your deposit 与 web 同取
// `yourDepositUsd`；Available 的 web 口径 `availableToTrade` 落在 Vault 详情的 Deposit，见 SIGLA-1051）。
// 不做 Create Vault（web 为空壳）与 Export（web 无）。
import { useState, type ReactElement } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import {
  useVaultDiscovery,
  useVaultFilterPreference,
  useVaultRangePreference,
  useVaultSortPreference,
  type VaultDiscoveryItem,
  type VaultSortKey,
} from "@sigla/vaults";
import { VAULT_DISCOVERY_OPTIONS, vaultDiscoveryListOf } from "@sigla/vaults/shell";

import { useAuthedAddress } from "../../../../platform/auth/AuthGate";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { TabBarSpacer } from "../../../../platform/navigation/TabBarSpacer";
import {
  Chip,
  ChoiceSheet,
  DropButton,
  FlashList,
  LoadMoreButton,
  Menu,
  PullRefreshControl,
  SearchField,
  Sheet,
  Skeleton,
  SkeletonList,
  Stat,
  StatePanel,
  useSheet,
} from "../../../../ui";
import {
  useVaultFilterLabels,
  useVaultRangeLabels,
  useVaultSortLabels,
  VAULT_MOBILE_SORT_KEYS,
} from "./vaultCopy";
import { VaultFilterSheet } from "./VaultFilterSheet";
import { VaultRow, VaultSectionHeader } from "./VaultRows";

type VaultSectionKind = "protocol" | "user";

type VaultListItem =
  | { readonly type: "section"; readonly kind: VaultSectionKind }
  | { readonly type: "vault"; readonly vault: VaultDiscoveryItem; readonly first: boolean }
  | { readonly type: "userCount"; readonly shown: number; readonly total: number };

function itemKey(item: VaultListItem): string {
  switch (item.type) {
    case "section":
      return `section-${item.kind}`;
    case "vault":
      return `vault-${item.vault.id}`;
    case "userCount":
      return "user-count";
  }
}

function sectionItems(
  kind: VaultSectionKind,
  vaults: readonly VaultDiscoveryItem[],
): VaultListItem[] {
  // 稿 `MvSection`：分区无行即整段不出（web 出空表；以稿为准）。
  if (vaults.length === 0) return [];
  return [
    { type: "section", kind },
    ...vaults.map((vault, index) => ({ type: "vault", vault, first: index === 0 }) as const),
  ];
}

/** 首读骨架：就绪态版式确定（TVL 文本块 + 搜索 + 两个下拉 + 行），照它排色块。 */
function VaultsLoadingSkeleton() {
  const { t } = useLingui();
  return (
    <View className="px-gutter pt-3.5">
      <SkeletonList
        testID="vaults-loading"
        accessibilityLabel={t`Loading…`}
        count={3}
        className="gap-3"
        header={
          <>
            <Skeleton className="h-[48px] w-1/2 rounded-sm" />
            <Skeleton className="h-11 w-full rounded-lg" />
            <Skeleton className="h-9 w-1/2 rounded-sm" />
          </>
        }
        itemClassName="h-[58px] w-full rounded-card"
      />
    </View>
  );
}

export function VaultTab() {
  const { t, i18n } = useLingui();
  const router = useRouter();
  // 登录 / 换号不重置搜索、过滤、排序（同 web `VaultsPage`）；分类随地址重算，结果自然跟着变。
  const address = useAuthedAddress();
  // 屏级 demand（ADR-0130）：explore 失焦即停这条 60s 读。
  const {
    data: vaults,
    isError,
    isRefetching,
    refetch,
  } = useVaultDiscovery(address, useScreenDemand());
  const filterLabels = useVaultFilterLabels();
  const rangeLabels = useVaultRangeLabels();
  const sortLabels = useVaultSortLabels();

  const [query, setQuery] = useState("");
  const [activeFilters, , toggleFilter] = useVaultFilterPreference();
  const [sort, , toggleSort] = useVaultSortPreference();
  const [range, setRange] = useVaultRangePreference();
  const { pageSize, ranges } = VAULT_DISCOVERY_OPTIONS;
  const [userShown, setUserShown] = useState(pageSize);
  const resetPaging = () => setUserShown(pageSize);

  // 访客不传查看者，同 web（分类落包内占位 leader，访客恒无 Leading）。
  const { protocolVaults, userVaults, totalTvlText } = vaultDiscoveryListOf({
    vaults,
    viewer: address,
    searchQuery: query,
    activeFilters,
    sort,
    range,
  });
  const shownUserVaults = userVaults.slice(0, userShown);

  const open = (id: string) => router.navigate(`/vault/${id}`);

  const changeSort = (key: VaultSortKey) => {
    toggleSort(key);
    resetPaging();
  };

  // 过滤 / 排序 sheet 归本列表持有（ADR-0233，SIGLA-1915）；body 读当下的过滤 / 排序态。
  const filterSheet = useSheet();
  const sortSheet = useSheet();
  const openFilter = () => void filterSheet.present();
  const openSort = () => void sortSheet.present();

  // 首读三态：有数据就照常渲染（后台重取失败不把已有列表换成错误页，下拉刷新即可重试）。
  const firstReadError = vaults === undefined && isError;
  const firstReadLoading = vaults === undefined && !isError;

  const items: VaultListItem[] =
    vaults === undefined
      ? []
      : [
          ...sectionItems("protocol", protocolVaults),
          ...sectionItems("user", shownUserVaults),
          ...(userVaults.length > 0
            ? [
                {
                  type: "userCount",
                  shown: shownUserVaults.length,
                  total: userVaults.length,
                } as const,
              ]
            : []),
        ];

  const empty: ReactElement = firstReadError ? (
    <StatePanel
      testID="vaults-error"
      message={t`Vault data unavailable. Check your connection and try again.`}
      onRetry={() => void refetch()}
    />
  ) : firstReadLoading ? (
    <VaultsLoadingSkeleton />
  ) : (
    <StatePanel testID="vaults-empty" message={t`No vaults found`} />
  );

  const filterSummary =
    activeFilters.length === 0
      ? t`None`
      : activeFilters.map((filter) => filterLabels[filter]).join(", ");

  const listHeader =
    vaults === undefined ? null : (
      <View className="pt-3.5">
        <Stat
          size="2xl"
          mono
          className="mx-0.5 mb-4 mt-0.5"
          label={t`Total Value Locked`}
          value={totalTvlText}
          testID="vaults-tvl"
        />
        <SearchField
          testID="vault-search"
          value={query}
          onChangeText={(next) => {
            setQuery(next);
            resetPaging();
          }}
          placeholder={t`Search by vault address, name or leader...`}
          className="mb-2"
        />
        <View className="mb-[18px] flex-row gap-2">
          <View className="min-w-0 flex-1 flex-row">
            <Chip
              testID="vault-filter-trigger"
              rightIcon="chevron-down"
              accessibilityLabel={i18n._(msg({ message: `Show vaults: ${ph({ filterSummary })}` }))}
              onPress={openFilter}
            >
              {i18n._(msg({ message: `Filter: ${ph({ filterSummary })}` }))}
            </Chip>
          </View>
          {/* 纯单选、选完即收 ⇒ 原生 pull-down（SIGLA-1689）；筛选是多选，仍开 sheet */}
          <Menu
            title={t`Snapshot range`}
            testID="vault-range-trigger"
            accessibilityLabel={i18n._(
              msg({ message: `Snapshot range: ${ph({ rangeLabel: rangeLabels[range] })}` }),
            )}
            options={ranges.map((value) => ({ value, label: rangeLabels[value] }))}
            value={range}
            onSelect={(next) => {
              setRange(next);
              resetPaging();
            }}
          >
            <DropButton label={rangeLabels[range]} />
          </Menu>
        </View>
      </View>
    );

  const renderItem = ({ item }: { item: VaultListItem }) => {
    switch (item.type) {
      case "section":
        return (
          <VaultSectionHeader
            kind={item.kind}
            sort={sort}
            onOpenSort={openSort}
            // 同列再点即翻转（同 web 列头）。
            onFlipDirection={() => changeSort(sort.key)}
          />
        );
      case "vault":
        return (
          <VaultRow
            vault={item.vault}
            range={range}
            viewerAddress={address}
            first={item.first}
            onPress={() => open(item.vault.id)}
          />
        );
      case "userCount":
        return (
          <Text
            testID="vaults-user-count"
            className="mt-2.5 text-center font-mono text-label text-muted-foreground"
          >
            {i18n._(
              msg({
                message: `${ph({ shown: item.shown })} of ${ph({ total: item.total })} user vaults`,
              }),
            )}
          </Text>
        );
    }
  };

  return (
    <>
      <FlashList
        testID="vaults-list"
        data={items}
        keyExtractor={itemKey}
        getItemType={(item) => item.type}
        renderItem={renderItem}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={empty}
        ListFooterComponent={
          <>
            <LoadMoreButton
              testID="vaults-load-more"
              remaining={userVaults.length - shownUserVaults.length}
              onPress={() => setUserShown((count) => count + pageSize)}
            />
            <TabBarSpacer />
          </>
        }
        contentContainerClassName="px-gutter pb-6"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        maintainVisibleContentPosition={{ disabled: true }}
        // 下拉刷新：vault 列表只有 staleTime 没有 refetchInterval，屏不卸载就不重取（SIGLA-618 裁决③）。
        // 🔴 闭包只捕获 `refetch` / `isRefetching` 两个稳定值，不捕获整份 query 对象——后者每 render
        // 换身份，会让这个元素跟着换身份，FlashList 的 props 一变表头与可见行的 SVG 全部重画。
        refreshControl={
          <PullRefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} />
        }
      />
      <Sheet controller={filterSheet} testID="vault-filter-native-sheet">
        <VaultFilterSheet
          filters={activeFilters}
          onToggle={(filter) => {
            toggleFilter(filter);
            resetPaging();
          }}
          onDone={filterSheet.confirm}
        />
      </Sheet>
      <Sheet controller={sortSheet} testID="vault-sort-native-sheet">
        <ChoiceSheet<VaultSortKey>
          title={t`Sort by`}
          testID="vault-sort"
          options={VAULT_MOBILE_SORT_KEYS.map((value) => ({ value, label: sortLabels[value] }))}
          value={sort.key}
          onSelect={(key) => {
            changeSort(key);
            sortSheet.confirm();
          }}
        />
      </Sheet>
    </>
  );
}
