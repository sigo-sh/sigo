import type { ReactNode } from "react";
import { View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import { usePerpsOrderBookSelection, type PerpMarket } from "@sigla/perps";
import {
  isHlOrderBookRenderable,
  type HlOrderBookState,
  type HlOrderBookStatusView,
} from "@sigla/shared-kernel";

import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import {
  Chip,
  ChoiceSheet,
  LoadingPanel,
  Sheet,
  SheetHeader,
  Skeleton,
  SkeletonBlocks,
  skeletonSlotKeys,
  Spinner,
  StatePanel,
  useSheet,
} from "../../ui";
import { BookSideSlot } from "./market-data/order-book/BookSideSlot";
import {
  BOOK_MAX_SIDE_DEPTH,
  BOOK_RATIO_ROW_HEIGHT,
  BOOK_SEAM_BOX_HEIGHT,
} from "./market-data/order-book/orderBookDepth";
import type { OrderBookPlaceholderMetrics } from "./market-data/order-book/OrderBookPanel";
import { useDismissSheetAfterSelectionCommit } from "./useDismissSheetAfterSelectionCommit";

/** 档位选择器只关心状态面，不关心 snapshot 的具体形状——perps 与 spot 共用。 */
export type OrderBookGroupingState = HlOrderBookStatusView;

/**
 * 订阅用的投影：把 snapshot 摘掉，档位表就不会被每一帧行情拖着重渲
 * （`SpotOrderBookPanel.integration.test.tsx` 直接钉这条）。
 * 逐分支重建而不是 `{...state}`，是为了保住判别联合。
 *
 * 本该住独立模块（react-doctor 的 only-export-components 会点它），但
 * `screens/trade` 单层已超 arch:dir-shape 上限，不为一条 fast-refresh 告警再加一个文件。
 */
export function projectOrderBookGrouping(state: HlOrderBookState<unknown>): OrderBookGroupingState {
  const base = {
    options: state.options,
    feed: state.feed,
    stale: state.stale,
    freshness: state.freshness,
    pendingOptionId: state.pendingOptionId,
    error: state.error,
    select: state.select,
    retry: state.retry,
  };
  return state.status === "present"
    ? {
        ...base,
        status: "present",
        selectedOptionId: state.selectedOptionId,
        activeStep: state.activeStep,
      }
    : { ...base, status: "empty", selectedOptionId: state.selectedOptionId };
}

function selectedLabel(state: OrderBookGroupingState): string {
  return state.options.find((option) => option.id === state.selectedOptionId)?.label ?? "—";
}

/**
 * 档位 sheet body：行形态走 `ChoiceSheet` 单门；「先 commit 新勾选、再起退场」走
 * `useDismissSheetAfterSelectionCommit`，与票据的选择型 sheet 同一套。关闭经 `onDone` 交还持有 sheet 的
 * `OrderBookGroupingSelector`（ADR-0233：body 不自关）。
 *
 * 切档在途（`pendingOptionId`）仍画列表——`selectedOptionId` 此时已是新档，勾选当场落到新行；
 * 只有一帧快照都还没有（`empty`）才退回转圈 / Retry。背后页面同步变（ADR-0148：半高 sheet 不停展示）。
 */
export function OrderBookGroupingSheet({
  state,
  onDone,
}: {
  readonly state: OrderBookGroupingState;
  readonly onDone: () => void;
}) {
  const { t } = useLingui();
  const dismissAfterCommit = useDismissSheetAfterSelectionCommit(state.selectedOptionId, onDone);

  if (state.status !== "present") {
    return (
      <>
        <SheetHeader title={<Trans>Order book grouping</Trans>} />
        <View className="px-5">
          {state.feed === "failed" ? (
            <StatePanel
              testID="order-book-grouping-failed"
              size="sm"
              message={t`Order book unavailable`}
              onRetry={state.retry}
            />
          ) : (
            <LoadingPanel testID={`order-book-grouping-${state.status}`} />
          )}
        </View>
      </>
    );
  }

  const onSelect = (optionId: string) => {
    // 点的就是当前档：没有状态要变，直接关。
    if (optionId === state.selectedOptionId) {
      onDone();
      return;
    }
    dismissAfterCommit.prepare(optionId);
    state.select(optionId);
  };

  return (
    <ChoiceSheet
      title={<Trans>Order book grouping</Trans>}
      testID="order-book-grouping"
      options={state.options.map((option) => ({
        value: option.id,
        label: option.label,
        testID: `order-book-grouping-option-${option.id.replaceAll(":", "-")}`,
      }))}
      value={state.selectedOptionId}
      onSelect={onSelect}
    />
  );
}

function PerpsOrderBookGroupingSheet({
  market,
  onDone,
}: {
  readonly market: PerpMarket;
  readonly onDone: () => void;
}) {
  return (
    <OrderBookGroupingSheet
      state={usePerpsOrderBookSelection(market, projectOrderBookGrouping, useScreenDemand())}
      onDone={onDone}
    />
  );
}

// 交易页与 Chart 底栏共用这一颗。稿是内容宽胶囊；Chart 稿上没有单独规格，跟这一颗走，不另留旧方角件。
// 档位 sheet 由本件自持（ADR-0233）：perps 直接给 `market`；spot / outcome 给 `renderSheet`，body 各自订阅
// 摘掉 snapshot 的档位投影（不被逐帧行情拖着重渲），关闭经 `onDone` 交回本件。
type OrderBookGroupingSelectorProps =
  | {
      readonly state: OrderBookGroupingState;
      readonly market: PerpMarket;
      readonly renderSheet?: never;
    }
  | {
      readonly state: OrderBookGroupingState;
      readonly market?: never;
      readonly renderSheet: (onDone: () => void) => ReactNode;
    };

export function OrderBookGroupingSelector({
  market,
  state,
  renderSheet,
}: OrderBookGroupingSelectorProps) {
  const { t } = useLingui();
  const sheet = useSheet();
  // 稳定引用（会话控制器建一次不变）：body 的「commit 后再退场」effect 以它为依赖，不随逐帧行情重跑。
  const close: () => void = sheet.confirm;
  const ready = isHlOrderBookRenderable(state);
  const selectable = ready && state.options.length > 1;
  const label = state.status === "empty" ? "—" : selectedLabel(state);

  return (
    <>
      {/* Chip 按内容宽、默认不换行：长 tick（0.0000001）把胶囊拉宽，不再定宽 48 缩字。
          盘口列约 150pt，这个长度仍是一行，不会把列顶撑高。 */}
      <Chip
        testID="order-book-grouping-trigger"
        accessibilityLabel={t`Order book grouping`}
        accessibilityValue={{ text: ready ? label : "—" }}
        disabled={!selectable}
        rightIcon="chevron-down"
        media={state.pendingOptionId !== undefined ? <Spinner /> : undefined}
        onPress={() => void sheet.present()}
      >
        {label}
      </Chip>
      <Sheet controller={sheet} testID="order-book-grouping-native-sheet">
        {renderSheet === undefined ? (
          <PerpsOrderBookGroupingSheet market={market} onDone={close} />
        ) : (
          renderSheet(close)
        )}
      </Sheet>
    </>
  );
}

/** 一侧最多 `BOOK_MAX_SIDE_DEPTH` 个槽。 */
const SKELETON_SLOT_KEYS = skeletonSlotKeys("book-skeleton", BOOK_MAX_SIDE_DEPTH);

/** 单侧档位行骨架：行盒高度直接吃就绪态算出的 `rowHeight`，两列宽度照抄 `BookRow`。 */
function BookSkeletonRows({ count, rowHeight }: { count: number; rowHeight: number }) {
  return (
    <>
      {SKELETON_SLOT_KEYS.slice(0, Math.max(0, count)).map((slotKey) => (
        <View
          key={slotKey}
          className="flex-row items-center justify-between"
          style={{ height: rowHeight }}
        >
          <View className="w-[76px]">
            <Skeleton className="h-2.5 w-14 rounded-xs" />
          </View>
          <View className="flex-1 items-end">
            <Skeleton className="h-2.5 w-10 rounded-xs" />
          </View>
        </View>
      ))}
    </>
  );
}

/**
 * 盘口骨架（SIGLA-643）——逐块对着 `OrderBookPanel` 的就绪态排：卖槽 + 中缝 + 买槽 + 买卖比条，
 * 档位区用同一个 `BookSideSlot`、行高与档数取自面板算好的量，故切 grouping 时**整块面高度不变**。
 * 槽高还没测出来时槽先空着撑开（ask 槽照样挂测量回调），下一帧补行。
 *
 * 盘口列还没拿到高度预算（`metrics` 缺席，首帧 / 行情详情屏的盘口 tab）时档位槽撑不开，
 * 退回 `min-h-40` 的一块。
 */
function OrderBookSkeleton({ metrics }: { metrics: OrderBookPlaceholderMetrics | undefined }) {
  if (metrics === undefined) {
    return (
      <SkeletonBlocks className="min-h-40 justify-center px-1">
        <Skeleton className="h-2.5 w-full rounded-xs" />
      </SkeletonBlocks>
    );
  }

  const { sideDepth = 0, rowHeight, onSlotLayout } = metrics;
  return (
    <SkeletonBlocks className="flex-1">
      <BookSideSlot side="ask" onLayout={onSlotLayout}>
        <BookSkeletonRows count={sideDepth} rowHeight={rowHeight} />
      </BookSideSlot>
      {/* 中缝：外边距与盒高钉成与就绪态同值，两态档位槽才逐 pt 同高（见 BOOK_SEAM_BOX_HEIGHT）。 */}
      <View
        className="my-[3px] flex-row items-center justify-between border-y border-hair py-[5px]"
        style={{ height: BOOK_SEAM_BOX_HEIGHT }}
        testID="order-book-skeleton-seam"
      >
        <Skeleton className="h-5 w-[70px] rounded-xs" />
        <Skeleton className="h-5 w-12 rounded-xs" />
      </View>
      <BookSideSlot side="bid">
        <BookSkeletonRows count={sideDepth} rowHeight={rowHeight} />
      </BookSideSlot>
      {/* 买卖比条：`mt-2.5` + 钉死行高，与就绪态同盒（见 BOOK_RATIO_ROW_HEIGHT）。 */}
      <View
        className="mt-2.5 flex-row items-center gap-1.5"
        style={{ height: BOOK_RATIO_ROW_HEIGHT }}
        testID="order-book-skeleton-ratio"
      >
        <Skeleton className="h-3.5 w-9 rounded-xs" />
        <Skeleton className="h-[5px] flex-1 rounded-xs" />
        <Skeleton className="h-3.5 w-9 rounded-xs" />
      </View>
    </SkeletonBlocks>
  );
}

/**
 * 盘口未就绪态（失败 → 文案 + Retry；其余 → 骨架）。
 *
 * `metrics` 由交易页盘口面板算好后回喂（`OrderBookPanel` 的 render prop）。
 * 行情详情屏的盘口 tab 不走那条排版推导（它固定 8 档、行高随字体自然撑），排不出准确骨架高度，
 * 故**不传**——退回与旧 spinner 同高的 `min-h-40` 一块，不去承诺一个算不准的版式。
 */
export function OrderBookStatePlaceholder({
  state,
  metrics,
}: {
  state: OrderBookGroupingState;
  metrics?: OrderBookPlaceholderMetrics;
}) {
  const { t } = useLingui();
  // 交易页盘口列已定高：占位吃满头部与 grouping 之间的档位区，grouping 才贴在列底。
  const fillsColumn = metrics !== undefined;

  // 只有一帧都没拿到过才轮得到整块失败态——有旧盘口时断线走「继续显示 + stale 标记」。
  if (state.feed === "failed") {
    return (
      <View className={`min-h-40 justify-center ${fillsColumn ? "flex-1" : ""}`}>
        <StatePanel
          testID="order-book-failed"
          size="sm"
          message={t`Order book unavailable`}
          onRetry={state.retry}
        />
      </View>
    );
  }

  return (
    <View
      className={fillsColumn ? "flex-1" : undefined}
      accessibilityLabel={
        state.pendingOptionId === undefined ? t`Loading order book` : t`Updating order book`
      }
      accessibilityRole="progressbar"
      testID={
        state.pendingOptionId === undefined ? "order-book-empty" : "order-book-switching-grouping"
      }
    >
      <OrderBookSkeleton metrics={metrics} />
    </View>
  );
}
