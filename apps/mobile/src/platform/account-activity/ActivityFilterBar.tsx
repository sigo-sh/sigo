// 账户活动表的筛选 / 排序 / 聚合控件（SIGLA-517；SIGLA-513 起 Trade 屏 Open Orders 面共用）——
// 窄屏与触屏形态：
// 一条横向 chip 条，每个 chip 打开一张选项 sheet——控件条自持一只原生 sheet（ADR-0233，SIGLA-1917），
// 主体 = 点开的那条轴，body 按轴分派；选中即回写并关闭，下拉 / 遮罩 / 返回键取消不改值。
//
// 不复制桌面表头形态，但当前条件、排序 key 与方向必须**可见且可读屏**：chip 上直接印当前值，
// 并给出 `accessibilityValue`（RN 把 label 盖在 Pressable 上，子文本对读屏不可见——
// 只换子文本等于「屏上变了、可断言面没变」，同 HistoryTableState 的 Retry 口径）。
import { useState } from "react";
import { Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type {
  AccountActivityFilterableTableKey,
  AccountActivityMarketFilter,
  AccountActivityMarketOption,
  AccountActivityOrdering,
  AccountActivityRoleFilter,
  AccountActivitySideFilter,
  AccountActivityTransferActionFilter,
  AccountActivityTypeFilter,
} from "@sigla/portfolio";
import {
  accountActivityTypeFilterOptions,
  nextAccountActivityOrdering,
} from "@sigla/portfolio/shell";

import {
  Checkbox,
  Chip,
  Icon,
  MarketListEmpty,
  SearchField,
  Sheet,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  useSheetWith,
} from "../../ui";
import { useThemeColors } from "../theme/useThemeColors";
import {
  ACTIVITY_SORT_COLUMNS,
  activityFilterAxes,
  sideLabelsForTable,
  unfilteredLabelsForTable,
  useActivityFilterLabels,
  type ActivitySortColumn,
} from "./activityFilterLabels";

const TEST_ID_PREFIX: Record<AccountActivityFilterableTableKey, string> = {
  orderHistory: "history-orders",
  tradeHistory: "history-trades",
  fundingHistory: "history-funding",
  openOrders: "open-orders",
  positions: "positions",
  transfers: "history-transfers",
  twap: "history-twap",
};

interface OptionItem<T extends string> {
  readonly value: T;
  readonly label: string;
}

/**
 * 通用单选 sheet body：选中只回调（落库 + 关闭由控件条接）。
 *
 * 标题走 `SheetHeader`（iOS 27 导航栏：居中标题、左侧关闭 ✕，浮在原生 header 槽）。
 * 不要在 body 里再画左对齐标题——那是内容行，不是顶栏。
 *
 * `search` 只给 Market sheet 用（SIGLA-828，照 mockup `screen-history.jsx` L907-999）：给了才渲染
 * 搜索框，按 label 子串本地过滤，零命中印 `No markets found`。查询词是 body 内部状态——原生 sheet
 * 懒挂载、关闭即卸载，每次点 chip 都是全新一次挂载，不需要跟外层同步。搜索框隔在顶栏和列表之间，
 * 列表不要 `underHeader`，否则会叠到搜索框上。
 */
function OptionSheet<T extends string>({
  title,
  testID,
  options,
  value,
  onSelect,
  search,
}: {
  title: string;
  testID: string;
  options: ReadonlyArray<OptionItem<T>>;
  value: T;
  onSelect: (next: T) => void;
  search?: { placeholder: string; emptyText: string };
}) {
  const colors = useThemeColors();
  const { height } = useWindowDimensions();
  const [query, setQuery] = useState("");
  const visibleOptions = search
    ? options.filter((option) => option.label.toLowerCase().includes(query.trim().toLowerCase()))
    : options;
  return (
    <View testID={testID}>
      <SheetHeader title={title} />
      {search ? (
        <SearchField
          testID={`${testID}-search`}
          className="mx-5 mb-2"
          value={query}
          onChangeText={setQuery}
          placeholder={search.placeholder}
        />
      ) : null}
      <SheetScrollView
        underHeader={search === undefined}
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="px-5"
      >
        <View accessibilityRole="radiogroup">
          {visibleOptions.map((option) => {
            const selected = option.value === value;
            return (
              <Pressable
                key={option.value}
                accessibilityRole="radio"
                accessibilityLabel={option.label}
                accessibilityState={{ selected }}
                testID={`${testID}-option-${option.value}`}
                onPress={() => onSelect(option.value)}
                className="flex-row items-center justify-between border-b border-hair py-3.5"
              >
                <Text
                  className={
                    selected
                      ? "text-title font-bold text-primary"
                      : "text-title font-bold text-foreground"
                  }
                >
                  {option.label}
                </Text>
                {selected ? <Icon name="checkmark" size={18} color={colors.primary} /> : null}
              </Pressable>
            );
          })}
        </View>
        {search && visibleOptions.length === 0 ? <MarketListEmpty text={search.emptyText} /> : null}
      </SheetScrollView>
    </View>
  );
}

/**
 * 排序 sheet：点新 key 从升序开始，再点同 key 切降序，第三次回默认序（`nextAccountActivityOrdering`）。
 * 当前 key 旁边直接印方向文案，不只靠箭头图标——图标读屏读不出来，Maestro 也断言不到。
 */
function SortSheet({
  table,
  testID,
  ordering,
  onSelect,
}: {
  table: AccountActivityFilterableTableKey;
  testID: string;
  ordering: AccountActivityOrdering | null;
  onSelect: (next: AccountActivityOrdering | null) => void;
}) {
  const { t } = useLingui();
  const labels = useActivityFilterLabels();
  const { height } = useWindowDimensions();
  // 各表的排序 key 是内核发布的定长列表（最多 10 个），一次渲染完即可；
  // 先落成局部数组，读起来也不用在 JSX 里再解一次表名。
  const columns = ACTIVITY_SORT_COLUMNS[table];

  return (
    <View testID={testID}>
      <SheetHeader title={t`Sort`} />
      <SheetScrollView
        underHeader
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="px-5"
      >
        {columns.map((column) => {
          const selected = ordering?.column === column;
          const label = labels.sortColumn[column as ActivitySortColumn];
          const directionLabel = selected ? labels.direction[ordering.direction] : undefined;
          return (
            <Pressable
              key={column}
              accessibilityRole="button"
              accessibilityLabel={label}
              {...(directionLabel ? { accessibilityValue: { text: directionLabel } } : {})}
              testID={`${testID}-option-${column}`}
              onPress={() => onSelect(nextAccountActivityOrdering(ordering, column))}
              className="flex-row items-center justify-between border-b border-hair py-3.5"
            >
              <Text
                className={
                  selected
                    ? "text-title font-bold text-primary"
                    : "text-title font-bold text-foreground"
                }
              >
                {label}
              </Text>
              {directionLabel ? (
                <Text className="text-label font-semibold text-primary">{directionLabel}</Text>
              ) : null}
            </Pressable>
          );
        })}
      </SheetScrollView>
    </View>
  );
}

/** 控件条自持 sheet 的主体：点开的是哪条轴（选项从当前 props 现读）。 */
type ActivityFilterSheetAxis = "type" | "action" | "side" | "role" | "market" | "sort";

/** 单个筛选 chip：印「轴名 · 当前值」，当前值非默认时高亮；⌄ 表示点开是选项 sheet。 */
function FilterChip({
  testID,
  label,
  value,
  isActive,
  onPress,
}: {
  testID: string;
  label: string;
  value: string;
  isActive: boolean;
  onPress: () => void;
}) {
  return (
    <Chip
      testID={testID}
      accessibilityLabel={label}
      accessibilityValue={{ text: value }}
      on={isActive}
      onPress={onPress}
      rightIcon="chevron-down"
    >
      {value}
    </Chip>
  );
}

/** 控件条回写的补丁：并集形状（各表只发它自己有的轴，见 `activityFilterAxes`）。 */
export interface ActivityFilterPatch {
  readonly type?: AccountActivityTypeFilter;
  readonly side?: AccountActivitySideFilter;
  readonly role?: AccountActivityRoleFilter;
  readonly market?: AccountActivityMarketFilter;
  readonly action?: AccountActivityTransferActionFilter;
  readonly aggregate?: boolean;
  readonly ordering?: AccountActivityOrdering | null;
}

/** 各表偏好的并集形状，与回写补丁同形：每张表只带它自己有的轴，缺的轴按 `all` 读。 */
type ActivityTablePreferences = ActivityFilterPatch;

export interface ActivityFilterBarProps {
  readonly table: AccountActivityFilterableTableKey;
  readonly values: ActivityTablePreferences;
  readonly marketOptions: ReadonlyArray<AccountActivityMarketOption>;
  /** 当前 Trade market 存在时才提供 `Active` 选项——否则它是一个永远筛不出行的死选项。 */
  readonly hasActiveMarket: boolean;
  readonly hasActiveFilters: boolean;
  readonly onChange: (patch: ActivityFilterPatch) => void;
  readonly onClearFilters: () => void;
  /** 方向轴平铺成 All / Long / Short 三枚 Chip（Vault 详情 Positions 照稿），默认是开 sheet 的下拉 chip。 */
  readonly flatSide?: boolean;
}

export function ActivityFilterBar({
  table,
  values,
  marketOptions,
  hasActiveMarket,
  hasActiveFilters,
  onChange,
  onClearFilters,
  flatSide = false,
}: ActivityFilterBarProps) {
  const { t } = useLingui();
  const labels = useActivityFilterLabels();
  // Type sheet 列哪些品类：TWAP 只有 Perps / Spot（SIGLA-835）——品类集合是内核按 HL 文档定的事实，
  // 壳不自己删 Outcomes。
  const typeOptions = accountActivityTypeFilterOptions(table);
  const filterSheet = useSheetWith<ActivityFilterSheetAxis>();
  const axes = activityFilterAxes(table);
  const prefix = TEST_ID_PREFIX[table];
  const sideLabels = sideLabelsForTable(table, labels);
  const side = values.side ?? "all";
  const market = values.market ?? "all";
  const action = values.action ?? "all";
  const ordering = values.ordering ?? null;

  // 持久化的市场筛选可能指向**本次没有加载到行**的市场（换了账户、或那个市场这次没成交）。
  // 此时选项列表里找不到它——但绝不能退回 `All`：chip 会一边高亮「已筛选」一边印「全部」，
  // 而下面的表是空的，用户被告知「什么都没筛」却什么都看不见。退回裸 key，并把它补进选项，
  // 让这个筛选至少是**可见且可取消**的。
  const selectedMarketKey = market.startsWith("market:")
    ? market.slice("market:".length)
    : undefined;
  const selectedMarketOption =
    market === "all" || market === "active"
      ? undefined
      : marketOptions.find((option) => option.value === market);
  // Open Orders 表的「未筛选」文案照 mockup 是 `All Pairs`/`All Types`，与三张历史表共用的
  // `All` 故意不同字（SIGLA-829）——选项 sheet 内部仍统一印 `All`，只有 chip 上的空值按表分岔。
  const unfilteredLabels = unfilteredLabelsForTable(table, labels);
  const marketLabel =
    market === "all"
      ? unfilteredLabels.market
      : market === "active"
        ? labels.market.active
        : (selectedMarketOption?.label ?? selectedMarketKey ?? unfilteredLabels.market);
  const sortLabel = ordering
    ? `${labels.sortColumn[ordering.column as ActivitySortColumn]} · ${
        labels.direction[ordering.direction]
      }`
    : t`Sort`;

  // 选中 = 回写 + 关闭（落库先于关闭，sheet 收起时背后的 chip 已印新值）；取消不回写。
  const select = (patch: ActivityFilterPatch) => {
    onChange(patch);
    filterSheet.controller.confirm();
  };
  const sheetBody = (axis: ActivityFilterSheetAxis) => {
    switch (axis) {
      case "type":
        return (
          <OptionSheet
            title={t`Type`}
            testID={`${prefix}-type-sheet`}
            value={values.type ?? "all"}
            options={typeOptions.map((value) => ({
              value,
              label: labels.type[value],
            }))}
            onSelect={(type) => select({ type })}
          />
        );
      case "action":
        return (
          <OptionSheet
            title={t`Action`}
            testID={`${prefix}-action-sheet`}
            value={action}
            options={(["all", "deposit", "withdrawal", "transfer"] as const).map((value) => ({
              value,
              label: labels.action[value],
            }))}
            onSelect={(next) => select({ action: next })}
          />
        );
      case "side":
        return (
          <OptionSheet
            title={t`Side`}
            testID={`${prefix}-side-sheet`}
            value={side}
            options={(["all", "buy", "sell"] as const).map((value) => ({
              value,
              label: sideLabels[value],
            }))}
            onSelect={(next) => select({ side: next })}
          />
        );
      case "role":
        return (
          <OptionSheet
            title={t`Role`}
            testID={`${prefix}-role-sheet`}
            value={values.role ?? "all"}
            options={(["all", "maker", "taker"] as const).map((value) => ({
              value,
              label: labels.role[value],
            }))}
            onSelect={(role) => select({ role })}
          />
        );
      case "market":
        return (
          <OptionSheet
            title={t`Market`}
            testID={`${prefix}-market-sheet`}
            value={market}
            options={[
              { value: "all" as const, label: labels.market.all },
              ...(hasActiveMarket
                ? [{ value: "active" as const, label: labels.market.active }]
                : []),
              ...marketOptions.map((option) => ({
                value: option.value,
                label: option.label,
              })),
              // 当前选中的市场这次没有行 → 选项列表里没有它，补一条，否则用户点不掉。
              ...(selectedMarketKey !== undefined && selectedMarketOption === undefined
                ? [{ value: market as `market:${string}`, label: selectedMarketKey }]
                : []),
            ]}
            onSelect={(next) => select({ market: next })}
            search={{ placeholder: t`Search`, emptyText: t`No markets found` }}
          />
        );
      case "sort":
        return (
          <SortSheet
            table={table}
            testID={`${prefix}-sort-sheet`}
            ordering={ordering}
            onSelect={(next) => select({ ordering: next })}
          />
        );
    }
  };

  return (
    <View testID={`${prefix}-filters`} collapsable={false} className="mb-2.5">
      {/* 满宽横滑，内容左右用页边距：chip 停在与列表、tab 同一条 gutter 上，滑出时可以出屏。
          调用方不要再外包 `px-gutter`，否则边距叠成 32。父级已经垫了页边距时，用 `-mx-gutter` 拉回满宽。 */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="gap-2 px-gutter py-0.5"
      >
        {axes.type ? (
          <FilterChip
            testID={`${prefix}-filter-type`}
            label={t`Type`}
            value={
              (values.type ?? "all") === "all"
                ? unfilteredLabels.type
                : labels.type[values.type ?? "all"]
            }
            isActive={(values.type ?? "all") !== "all"}
            onPress={() => void filterSheet.present("type")}
          />
        ) : null}
        {axes.action ? (
          <FilterChip
            testID={`${prefix}-filter-action`}
            label={t`Action`}
            value={labels.action[action]}
            isActive={action !== "all"}
            onPress={() => void filterSheet.present("action")}
          />
        ) : null}
        {axes.side && flatSide
          ? (["all", "buy", "sell"] as const).map((value) => (
              <Chip
                key={value}
                testID={`${prefix}-filter-side-${value}`}
                on={side === value}
                onPress={() => onChange({ side: value })}
              >
                {sideLabels[value]}
              </Chip>
            ))
          : null}
        {axes.side && !flatSide ? (
          <FilterChip
            testID={`${prefix}-filter-side`}
            label={t`Side`}
            value={sideLabels[side]}
            isActive={side !== "all"}
            onPress={() => void filterSheet.present("side")}
          />
        ) : null}
        {axes.role ? (
          <FilterChip
            testID={`${prefix}-filter-role`}
            label={t`Role`}
            value={labels.role[values.role ?? "all"]}
            isActive={(values.role ?? "all") !== "all"}
            onPress={() => void filterSheet.present("role")}
          />
        ) : null}
        {axes.market ? (
          <FilterChip
            testID={`${prefix}-filter-market`}
            label={t`Market`}
            value={marketLabel}
            isActive={market !== "all"}
            onPress={() => void filterSheet.present("market")}
          />
        ) : null}
        {axes.sort ? (
          <FilterChip
            testID={`${prefix}-filter-sort`}
            label={t`Sort`}
            value={sortLabel}
            isActive={ordering !== null}
            onPress={() => void filterSheet.present("sort")}
          />
        ) : null}
        {axes.aggregate ? (
          <Chip
            testID={`${prefix}-filter-aggregate`}
            role="checkbox"
            accessibilityLabel={t`Aggregate`}
            on={values.aggregate ?? false}
            onPress={() => onChange({ aggregate: !(values.aggregate ?? false) })}
            media={<Checkbox checked={values.aggregate ?? false} />}
          >
            {t`Aggregate`}
          </Chip>
        ) : null}
        {hasActiveFilters ? (
          <Chip
            testID={`${prefix}-clear-filters`}
            accessibilityLabel={t`Clear filters`}
            onPress={onClearFilters}
            leftIcon="close"
          >
            {t`Clear filters`}
          </Chip>
        ) : null}
      </ScrollView>
      <Sheet controller={filterSheet.controller} testID={`${prefix}-filter-native-sheet`}>
        {filterSheet.subject !== null && sheetBody(filterSheet.subject)}
      </Sheet>
    </View>
  );
}
