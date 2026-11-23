// 历史表的按表状态呈现（SIGLA-519）—— loading / 真实空 / 终态错误+Retry / 带旧行的刷新失败。
//
// 🔒 存在意义：历史是审计数据。旧实现把「零行」直接印成 `No … history`，于是一次查询失败
// 会告诉用户「你从来没下过单 / 没成交过 / 没付过资金费」。本组件只认 `AccountHistoryRead`
// 判别联合，渲染不出契约没告诉它的状态——真实空态只可能来自 ready。
//
// ready / degraded 的行经 `src/ui` 的 FlashList 单门渲染（ADR-0124）：三张表是 2000 行窗口
// （SIGLA-705），`.map()` 塞 ScrollView 会一次挂全部节点。stale / 截断提示走 `ListHeaderComponent`，
// 空态走 `ListEmptyComponent`，两者都在列表滚动的语义里。
//
// 三张表共用本组件，但 testID / 文案按表分叉：一张表的失败不得让另一张表的断言面变化。
import type { ReactElement } from "react";
import { Text, View, type RefreshControlProps } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { AccountHistoryRead, AccountHistoryTable } from "@sigla/portfolio";

import { Button, Callout, DegradedNotice, ErrorCard, FlashList } from "../../../ui";
import { HISTORY_CARD_SHAPE, HistoryCardListSkeleton, type HistoryCardShape } from "./historyCards";

const TEST_ID_PREFIX: Record<AccountHistoryTable, string> = {
  orderHistory: "history-orders",
  tradeHistory: "history-trades",
  fundingHistory: "history-funding",
};

/** 各表的骨架卡形状 —— 逐表对着它 `renderCard` 出来的那张卡取（形状本身住 `historyCards`）。 */
const SKELETON_SHAPE: Record<AccountHistoryTable, HistoryCardShape> = {
  orderHistory: HISTORY_CARD_SHAPE.orderHistory,
  tradeHistory: HISTORY_CARD_SHAPE.trade,
  fundingHistory: HISTORY_CARD_SHAPE.funding,
};

interface HistoryTableCopy {
  /** query 成功且零行时的真实空态文案。 */
  readonly empty: string;
  /** 筛完零命中的文案（SIGLA-828，照 mockup `screen-history.jsx` 按表区分）。 */
  readonly filteredEmpty: string;
  /** 无缓存终态失败的安全说明（不透传底层 error message）。 */
  readonly error: string;
  /** Retry 的具名 accessibility label（读屏/Maestro 靠它区分是哪张表的 Retry）。 */
  readonly retry: string;
}

function useTableCopy(table: AccountHistoryTable): HistoryTableCopy {
  const { t } = useLingui();
  if (table === "tradeHistory") {
    return {
      empty: t`No trade history`,
      filteredEmpty: t`No trades match these filters`,
      error: t`We couldn’t load your trade history.`,
      retry: t`Retry loading trade history`,
    };
  }
  if (table === "fundingHistory") {
    return {
      empty: t`No funding history`,
      filteredEmpty: t`No funding payments match these filters`,
      error: t`We couldn’t load your funding history.`,
      retry: t`Retry loading funding history`,
    };
  }
  return {
    empty: t`No order history`,
    filteredEmpty: t`No orders match these filters`,
    error: t`We couldn’t load your order history.`,
    retry: t`Retry loading order history`,
  };
}

/**
 * 窗口截断提示（SIGLA-517）。只在真被截断时渲染：没截断还印一句「当前展示 N / 共 N」
 * 是在暗示还有看不到的行。计数取过滤后的匹配总数，不是账户的全部历史。
 */
function TruncationNotice({
  prefix,
  visibleCount,
  matchingCount,
}: {
  prefix: string;
  visibleCount: number;
  matchingCount: number;
}) {
  const { i18n } = useLingui();
  // 用 `i18n._` + 对象占位符（同 historyCards 口径）而不是 `<Trans>`：整句要落成**一个**
  // 字符串叶子，读屏与 Maestro 才读得到完整句子；`<Trans>` 会在 Text 下再插一层元素。
  const message = i18n._(
    msg({
      message: `Showing ${ph({ visible: String(visibleCount) })} of ${ph({ total: String(matchingCount) })} matching records`,
    }),
  );
  return (
    <Callout testID={`${prefix}-truncated`} tone="neutral" alert className="mb-2">
      {message}
    </Callout>
  );
}

/**
 * 筛完零命中（SIGLA-517）—— 与 ready 的真实空历史是**两种**反馈：
 * 前者靠清空筛选就能恢复，后者清了也还是空。给出清除入口，不让用户以为账户是空的。
 * Deposits & Withdrawals（SIGLA-833）不走本组件的读状态管线，但复用同一张 filtered-empty 卡。
 */
export function FilteredEmptyNote({
  prefix,
  text,
  onClear,
}: {
  prefix: string;
  text: string;
  onClear: () => void;
}) {
  const { t } = useLingui();
  return (
    <View className="items-center gap-2 py-10">
      <Text testID={`${prefix}-filtered-empty`} className="text-center text-body text-text-3">
        {text}
      </Text>
      <Button
        testID={`${prefix}-filtered-empty-clear`}
        variant="link"
        size="regular"
        onPress={onClear}
      >
        {t`Clear filters`}
      </Button>
    </View>
  );
}

/** 列表填满筛选条下面的剩余高度。外层是 `flex-1` 列，不给 flex 就只有内容高。 */
const LIST_STYLE = { flex: 1 } as const;

/** 纯呈现：只认契约，不认数据来源。行列表经 `src/ui` FlashList 单门渲染。 */
export function HistoryTableState<TRow>({
  table,
  read,
  renderRow,
  keyExtractor,
  refreshControl,
  contentContainerClassName,
  window: windowInfo,
}: {
  table: AccountHistoryTable;
  read: AccountHistoryRead<TRow>;
  /** 行渲染器：`first` 为该列表首行（无 hair 分隔线）。 */
  renderRow: (row: TRow, first: boolean) => ReactElement;
  /** FlashList 行 key（ADR-0124 v2 强建议；三张表行都带 id）。 */
  keyExtractor: (row: TRow) => string;
  /** 屏内 scroller 的下拉刷新控件；省略即该表无此通道（funding）。 */
  refreshControl?: ReactElement<RefreshControlProps>;
  /** 与屏内非表格 tab 的 ScrollView 同源的 content padding（壳决定，表只套用）。 */
  contentContainerClassName?: string;
  /** 窗口与筛选反馈；省略即「本表不做筛选/截断」（TWAP 等仍按旧形态渲染）。 */
  window?: {
    readonly visibleCount: number;
    readonly matchingCount: number;
    readonly isTruncated: boolean;
    readonly isFilteredEmpty: boolean;
    readonly onClearFilters: () => void;
  };
}) {
  const { t } = useLingui();
  const copy = useTableCopy(table);
  const prefix = TEST_ID_PREFIX[table];

  if (read.kind === "loading") {
    // 骨架照本表自己的卡形状排（SIGLA-643）：三张表的卡不同形，共用一种骨架会在切 tab 时跳版。
    return (
      <HistoryCardListSkeleton
        {...SKELETON_SHAPE[table]}
        testID={`${prefix}-loading`}
        label={t`Loading…`}
      />
    );
  }

  if (read.kind === "error") {
    return (
      <ErrorCard
        testID={`${prefix}-error`}
        message={copy.error}
        hint={t`Check your connection and try again.`}
        retryLabel={copy.retry}
        onRetry={read.retry}
        isRetrying={read.isRetrying}
      />
    );
  }

  // 无 read identity：屏级已经渲染登录引导，这里不再重复劝导，也不给永远无效的 Retry。
  if (read.kind === "unavailable") return null;

  // 列表头：stale / 截断两条提示随内容滚出视口，与旧 ScrollView 内的布局同语义。
  const header =
    read.kind === "degraded" || windowInfo?.isTruncated ? (
      <View>
        {read.kind === "degraded" ? (
          // 刷新失败：整批旧行照常在场，只是明确说清它们不是最新的。
          <DegradedNotice
            testID={`${prefix}-stale`}
            className="mb-2"
            message={t`Couldn’t refresh. Showing the results that loaded earlier.`}
            retryLabel={copy.retry}
            onRetry={read.retry}
            isRetrying={read.isRetrying}
          />
        ) : null}
        {windowInfo?.isTruncated ? (
          <TruncationNotice
            prefix={prefix}
            visibleCount={windowInfo.visibleCount}
            matchingCount={windowInfo.matchingCount}
          />
        ) : null}
      </View>
    ) : null;

  // 空态的三种说法各归各的：筛完零命中（可清除）／ ready 的真实空历史 ／
  // degraded 的零行——后者是「上次成功时就是空的、这次还没刷上」，再印一句
  // `No … history` 会和正上方的刷新失败提示互相打脸。
  const empty = windowInfo?.isFilteredEmpty ? (
    <FilteredEmptyNote
      prefix={prefix}
      text={copy.filteredEmpty}
      onClear={windowInfo.onClearFilters}
    />
  ) : read.kind === "ready" && read.rows.length === 0 ? (
    <Text testID={`${prefix}-empty`} className="py-10 text-center text-body text-text-3">
      {copy.empty}
    </Text>
  ) : null;

  // `-resolved` 是「这张表已落到某个带行的终态」的正向锚点：Maestro 的失败态断言全是
  // assertNotVisible，没有它的话「整屏什么都没渲染」也能全绿。
  return (
    <FlashList
      style={LIST_STYLE}
      testID={`${prefix}-resolved`}
      data={read.rows}
      keyExtractor={keyExtractor}
      renderItem={({ item, index }) => renderRow(item, index === 0)}
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      refreshControl={refreshControl}
      contentContainerClassName={contentContainerClassName}
    />
  );
}
