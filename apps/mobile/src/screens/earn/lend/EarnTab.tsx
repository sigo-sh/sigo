// Explore › Earn 子 tab（SIGLA-1047 只读 + SIGLA-1048 写动作）—— 功能以 web `/earn` 为准，UI 以设计稿
// explore-earn.jsx 为准。数据全走 `@sigla/lending` 包根下沉投影（SIGLA-1046）：表格三态
// `projectEarnTablesState`、汇总 `calculateLendingSummary`、动作资格 Earn Action Eligibility、两份历史行投影；
// 本屏只装配与渲染。
//
// 版式：一条 FlashList 装整页——列表头 = 汇总卡 + 四动作栏 + 三视图 LineTabs，数据随视图换：
// Supply & Borrow（两段紧凑行，点行开 Asset sheet）/ Interest / Action History（Load more 按钮，每次多露一页）。两份历史是全量
// 读模型（REST + WS 增量），「Load more」= 客户端分段渲染，同 web 的 tab 内分页口径。
// `maintainVisibleContentPosition` 关掉：三个视图的数据互不相干、排序会整体重排，锚定「上一屏首个可见行」
// 没有意义且会把视图切换钉在旧位置（SIGLA-853 同因）；新数据只在尾部追加或整体替换，不需要锚定。
//
// 访客：只读面照常（reserves 是公共读），汇总无账户 ⇒ `--`；写入口全部可点，点了拉起登录 sheet。
// 写动作：入口先过签名门（访客 → 登录 sheet、未 Enable Trading → Enable Trading sheet），放行后呈现本 tab 自持的
// 写动作 sheet，会话绑定发起地址（失效即收起，见 `EarnActionSheet`）。
// sheet 全归本 tab 持有（ADR-0233，SIGLA-1915）：写动作 / Asset 详情 / 排序三只。Asset 详情点动作 ⇒ 先收起详情，原生关闭
// 完成后再过签名门、呈现写动作 sheet（互不相关的 sheet 依次呈现）；进现货交易页同样等关闭完成。
import { useState, type ReactElement } from "react";
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import {
  useEarnActionHistory,
  useEarnInterestHistory,
  useLendingWriteEntryAction,
  type BorrowTableColumn,
  type EarnActionAvailability,
  type EarnActionDisabledReason,
  type EarnActionDisplayRow,
  type EarnActionSelection,
  type EarnBorrowDisplayRow,
  type EarnInterestDisplayRow,
  type EarnSupplyDisplayRow,
  type EarnTableOrdering,
  type SupplyTableColumn,
} from "@sigla/lending";
import { earnBorrowDisplayRows, earnSupplyDisplayRows } from "@sigla/lending/shell";
import type { Address } from "@sigla/shared-kernel";
import { useSpotTokenDirectory, useSpotUsdcTradeLocatorOf } from "@sigla/spot";

import { useAuthedAddress } from "../../../platform/auth/AuthGate";
import { useTradeTargetSelection } from "../../../platform/market-picker/tradeTarget";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { TabBarSpacer } from "../../../platform/navigation/TabBarSpacer";
import {
  DegradedNotice,
  FlashList,
  LineTabs,
  LoadMoreButton,
  Sheet,
  StatePanel,
  useSheetWith,
} from "../../../ui";
import { CsvExportButton } from "../CsvExportButton";
import { disabledReasonMessage } from "./earnActionCopy";
import { EarnActionSheet, useEarnActionSheetGuard, type EarnActionExit } from "./EarnActionSheet";
import { EarnAssetSheet, type EarnAssetExit, type EarnAssetSubject } from "./EarnAssetSheet";
import { EarnActionRowView, EarnInterestRowView } from "./EarnHistoryRows";
import { EarnHeaderActionBar, EarnSummaryCard } from "./EarnOverview";
import type { EarnSide } from "./earnReserveColumns";
import {
  BorrowReserveRow,
  EarnSectionHeader,
  EarnSortChoices,
  SupplyReserveRow,
  type EarnActionRequest,
  type EarnReserveDeps,
} from "./EarnReserveRows";
import { useEarnTables } from "./useEarnTables";

type EarnView = "supplyBorrow" | "interest" | "history";

/** 历史视图每次多露的行数（同 web tab 内分页的页长）。 */
const HISTORY_PAGE_SIZE = 25;

const DEFAULT_ORDERING = { key: "asset", direction: "asc" } as const;

type EarnListItem =
  | { readonly type: "accountError" }
  | { readonly type: "section"; readonly side: "supply" | "borrow" }
  | { readonly type: "supply"; readonly row: EarnSupplyDisplayRow }
  | { readonly type: "borrow"; readonly row: EarnBorrowDisplayRow }
  | { readonly type: "interest"; readonly row: EarnInterestDisplayRow }
  | { readonly type: "action"; readonly row: EarnActionDisplayRow };

function itemKey(item: EarnListItem): string {
  switch (item.type) {
    case "accountError":
      return "account-error";
    case "section":
      return `section-${item.side}`;
    case "supply":
    case "borrow":
      return `${item.type}-${String(item.row.token)}`;
    case "interest":
    case "action":
      return `${item.type}-${item.row.id}`;
  }
}

/** 两段已排序的展示行（`earnSupplyDisplayRows` / `earnBorrowDisplayRows`）→ 列表项。 */
function reserveItems(
  rows: {
    readonly supply: ReadonlyArray<EarnSupplyDisplayRow>;
    readonly borrow: ReadonlyArray<EarnBorrowDisplayRow>;
  },
  accountFailed: boolean,
): EarnListItem[] {
  const { supply, borrow } = rows;
  return [
    ...(accountFailed ? [{ type: "accountError" } as const] : []),
    ...(supply.length > 0 ? [{ type: "section", side: "supply" } as const] : []),
    ...supply.map((row) => ({ type: "supply", row }) as const),
    ...(borrow.length > 0 ? [{ type: "section", side: "borrow" } as const] : []),
    ...borrow.map((row) => ({ type: "borrow", row }) as const),
  ];
}

export function EarnTab() {
  const address = useAuthedAddress();
  // 换号即重置视图内的分段与排序（同 web 历史 tab 按地址 key 重挂）。
  return <EarnTabBody key={address ?? "guest"} address={address} />;
}

function EarnTabBody({ address }: { readonly address: Address | undefined }) {
  const tradeTarget = useTradeTargetSelection();
  const { t, i18n } = useLingui();
  const router = useRouter();
  const demand = useScreenDemand();
  const [view, setView] = useState<EarnView>("supplyBorrow");
  const [visibleCount, setVisibleCount] = useState(HISTORY_PAGE_SIZE);
  const [supplyOrdering, setSupplyOrdering] =
    useState<EarnTableOrdering<SupplyTableColumn>>(DEFAULT_ORDERING);
  const [borrowOrdering, setBorrowOrdering] =
    useState<EarnTableOrdering<BorrowTableColumn>>(DEFAULT_ORDERING);

  const {
    reserves,
    account,
    accountMode,
    spot,
    tables,
    view: tablesView,
    candidates,
    defaultTokens: defaults,
    repayKind,
    summary,
    headerDisabledReasons,
  } = useEarnTables(address, demand);
  const spotDirectory = useSpotTokenDirectory(demand);
  const spotTradeLocatorOf = useSpotUsdcTradeLocatorOf(demand);
  const {
    interest,
    rows: interestRows,
    csv: interestCsv,
  } = useEarnInterestHistory(address, demand, spot.tokens);
  const {
    actions: earnActions,
    rows: actionRows,
    csv: actionCsv,
  } = useEarnActionHistory(address, demand, {
    accountMode: accountMode.data,
    tokens: spot.tokens,
  });
  // 表格未就绪时两段都为空（loading / error 态不出行）。
  const readyTables = tablesView.kind === "ready" ? tablesView.tables : undefined;
  const supplyRows = earnSupplyDisplayRows(readyTables?.supply.rows ?? [], supplyOrdering);
  const borrowRows = earnBorrowDisplayRows(readyTables?.borrow.rows ?? [], borrowOrdering);
  // 访客：任何写入口都可点，点了只过签名门（门拉起登录 sheet），不按资格置灰（PRD「访客任何写入口触发
  // 登录」；web 访客置灰，mobile 刻意不复刻）。登录后资格照常由 Earn Action Eligibility 逐条裁定。
  const guest = address === undefined;
  // 动作资格逐条由 Earn Action Eligibility 裁定；这里只剩签名门（已登录但账户模式未知时不开门）。
  const writeEntry = useLendingWriteEntryAction(guest || accountMode.data !== undefined);
  const portfolioMargin = accountMode.data === "portfolioMargin";

  const actionSheet = useSheetWith<EarnActionSelection, EarnActionExit>();
  const assetSheet = useSheetWith<EarnAssetSubject, EarnAssetExit>();
  const sortSheet = useSheetWith<EarnSide>();
  useEarnActionSheetGuard(actionSheet, { address, candidates });

  const openMarket = (pair: string) =>
    tradeTarget.open(
      { kind: "spot", locator: pair },
      { openTrade: () => router.navigate("/(tabs)/trade") },
    );

  // 签名门放行（`ran`）才开 sheet；门挡下时门自己已拉起登录 / Enable Trading sheet。
  const onAction = async (request: EarnActionRequest): Promise<void> => {
    const entry = await writeEntry.run();
    if (!entry.ran) return;
    const outcome = await actionSheet.present({ ...request, address });
    if (outcome.status === "confirmed" && outcome.value.kind === "openMarket") {
      openMarket(outcome.value.locator);
    }
  };
  const header = tables?.header;
  const headerAction = (
    availability: EarnActionAvailability | undefined,
    disabledReason: EarnActionDisabledReason | undefined,
    request: EarnActionRequest | undefined,
  ) => ({
    enabled:
      !writeEntry.disabled &&
      (guest || (availability?.enabled === true && request?.token !== undefined)),
    reason: disabledReasonMessage(disabledReason),
    onPress: () => {
      if (guest) void writeEntry.run();
      else if (request !== undefined) void onAction(request);
    },
  });
  const tokenRequest = (kind: EarnActionRequest["kind"], token: number | undefined) =>
    token === undefined ? undefined : { kind, token };

  const deps: EarnReserveDeps = {
    // 规范定位串（显示名 pair，撞车输家 `@NNN`，ADR-0167），不拿非唯一的显示名当导航目标。
    tradeCoinFor: spotTradeLocatorOf,
    tokenIdFor: (token) => spotDirectory.tokenFor(token)?.tokenId,
    actionsEnabled: !writeEntry.disabled,
    promptLogin: guest,
    repayKind,
  };

  // 点行 ⇒ Asset 详情 sheet（字段 + 动作都在里面，行数据由 sheet 自己实时读）；出口在原生关闭完成后执行。
  const openAsset = async (side: EarnSide, token: number): Promise<void> => {
    const outcome = await assetSheet.present({ side, token });
    if (outcome.status !== "confirmed") return;
    const exit = outcome.value;
    if (exit.kind === "action") await onAction(exit.request);
    else openMarket(exit.pair);
  };

  const retryReserves = () => {
    void reserves.refetch();
    spot.refetch();
    void accountMode.refetch();
  };

  const listState = (): { items: EarnListItem[]; total: number; empty: ReactElement } => {
    switch (view) {
      case "supplyBorrow": {
        if (tablesView.kind === "error") {
          return {
            items: [],
            total: 0,
            empty: (
              <StatePanel
                testID="earn-reserves-error"
                message={t`Supply assets are unavailable.`}
                onRetry={retryReserves}
              />
            ),
          };
        }
        if (tablesView.kind === "loading") {
          return {
            items: [],
            total: 0,
            empty: (
              <StatePanel testID="earn-reserves-loading" message={t`Loading supply assets…`} />
            ),
          };
        }
        const items = reserveItems({ supply: supplyRows, borrow: borrowRows }, account.isError);
        return {
          items,
          total: items.length,
          empty: <StatePanel testID="earn-reserves-empty" message={t`No assets available`} />,
        };
      }
      case "interest": {
        const empty =
          interest.isError && interestRows.length === 0 ? (
            <StatePanel
              testID="earn-interest-error"
              message={t`Interest history is unavailable.`}
              onRetry={() => void interest.refetch()}
            />
          ) : interest.isLoading ? (
            <StatePanel testID="earn-interest-loading" message={t`Loading interest…`} />
          ) : (
            <StatePanel testID="earn-interest-empty" message={t`No interest yet`} />
          );
        return {
          items: interestRows.slice(0, visibleCount).map((row) => ({ type: "interest", row })),
          total: interestRows.length,
          empty,
        };
      }
      case "history": {
        const loading =
          earnActions.isLoading ||
          (address !== undefined &&
            earnActions.data !== undefined &&
            accountMode.data === undefined);
        const empty =
          earnActions.isError && actionRows.length === 0 ? (
            <StatePanel
              testID="earn-history-error"
              message={t`Earn action history is unavailable.`}
              onRetry={() => void earnActions.refetch()}
            />
          ) : loading ? (
            <StatePanel testID="earn-history-loading" message={t`Loading earn actions…`} />
          ) : (
            <StatePanel testID="earn-history-empty" message={t`No earn transactions yet`} />
          );
        return {
          items: actionRows.slice(0, visibleCount).map((row) => ({ type: "action", row })),
          total: actionRows.length,
          empty,
        };
      }
    }
  };
  const { items, total, empty } = listState();

  const listHeader = (
    <View className="pt-3.5">
      <EarnSummaryCard
        healthFactorPercent={summary.healthFactorPercent}
        totalSuppliedUsdc={summary.totalSuppliedUsdc}
        totalBorrowedUsdc={summary.totalBorrowedUsdc}
        portfolioMargin={portfolioMargin}
      />
      <EarnHeaderActionBar
        supply={headerAction(
          header?.supply,
          headerDisabledReasons?.supply,
          tokenRequest("supply", defaults.supply),
        )}
        withdraw={headerAction(
          header?.withdraw,
          headerDisabledReasons?.withdraw,
          tokenRequest("withdraw", header?.withdraw.token),
        )}
        borrow={headerAction(
          header?.borrow,
          headerDisabledReasons?.borrow,
          tokenRequest("borrow", defaults.borrow),
        )}
        repay={headerAction(
          header?.repay,
          headerDisabledReasons?.repay,
          tokenRequest(repayKind, header?.repay.token),
        )}
      />
      <View className="mb-3.5">
        <LineTabs
          testID="earn-view"
          size="kit"
          value={view}
          onChange={(next) => {
            setView(next);
            setVisibleCount(HISTORY_PAGE_SIZE);
          }}
          options={[
            { value: "supplyBorrow", label: t`Supply & Borrow` },
            { value: "interest", label: t`Interest` },
            { value: "history", label: t`Action History` },
          ]}
        />
      </View>
      {/* 稿 `MeLogBar` 右侧：导出全量（不随滚动分段截断），内容同 web 两份 CSV；无数据置灰同 web。 */}
      {view === "interest" && (
        <View className="mb-2 flex-row justify-end px-1">
          <CsvExportButton
            testID="earn-interest-export"
            disabled={interestRows.length === 0}
            request={{
              build: () => interestCsv.build(i18n.locale),
              fileName: interestCsv.fileName,
            }}
          />
        </View>
      )}
      {view === "history" && (
        <View className="mb-2 flex-row justify-end px-1">
          <CsvExportButton
            testID="earn-history-export"
            disabled={actionRows.length === 0}
            request={{
              build: () => actionCsv.build(i18n.locale),
              fileName: actionCsv.fileName,
            }}
          />
        </View>
      )}
    </View>
  );

  const renderItem = ({ item }: { item: EarnListItem }) => {
    switch (item.type) {
      case "accountError":
        return (
          <DegradedNotice
            testID="earn-account-error"
            className="mb-3"
            message={t`Account lending data is unavailable.`}
            onRetry={() => void account.refetch()}
          />
        );
      case "section":
        return item.side === "supply" ? (
          <EarnSectionHeader
            side="supply"
            columns={tables?.supply.columns ?? []}
            ordering={supplyOrdering}
            onOrderingChange={setSupplyOrdering}
            onOpenSort={() => void sortSheet.present("supply")}
          />
        ) : (
          <EarnSectionHeader
            side="borrow"
            columns={tables?.borrow.columns ?? []}
            ordering={borrowOrdering}
            onOrderingChange={setBorrowOrdering}
            onOpenSort={() => void sortSheet.present("borrow")}
          />
        );
      case "supply":
        return (
          <SupplyReserveRow
            row={item.row}
            deps={deps}
            onPress={() => void openAsset("supply", item.row.token)}
          />
        );
      case "borrow":
        return (
          <BorrowReserveRow
            row={item.row}
            deps={deps}
            onPress={() => void openAsset("borrow", item.row.token)}
          />
        );
      case "interest":
        return <EarnInterestRowView row={item.row} />;
      case "action":
        return <EarnActionRowView row={item.row} />;
    }
  };

  return (
    <>
      <FlashList
        testID="earn-list"
        data={items}
        keyExtractor={itemKey}
        getItemType={(item) => item.type}
        renderItem={renderItem}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={empty}
        ListFooterComponent={
          <>
            {view !== "supplyBorrow" && (
              <LoadMoreButton
                testID="earn-load-more"
                remaining={total - visibleCount}
                onPress={() => setVisibleCount((count) => count + HISTORY_PAGE_SIZE)}
              />
            )}
            <TabBarSpacer />
          </>
        }
        contentContainerClassName="px-gutter pb-6"
        maintainVisibleContentPosition={{ disabled: true }}
      />
      <Sheet controller={actionSheet.controller} testID="earn-action-native-sheet">
        {actionSheet.subject !== null && (
          <EarnActionSheet initial={actionSheet.subject} onExit={actionSheet.controller.confirm} />
        )}
      </Sheet>
      <Sheet controller={assetSheet.controller} testID="earn-asset-native-sheet">
        {assetSheet.subject !== null && (
          <EarnAssetSheet
            subject={assetSheet.subject}
            deps={deps}
            onExit={assetSheet.controller.confirm}
          />
        )}
      </Sheet>
      <Sheet controller={sortSheet.controller} testID="earn-sort-native-sheet">
        {sortSheet.subject === "supply" && (
          <EarnSortChoices
            side="supply"
            columns={tables?.supply.columns ?? []}
            ordering={supplyOrdering}
            onSelect={(next) => {
              setSupplyOrdering(next);
              sortSheet.controller.confirm();
            }}
          />
        )}
        {sortSheet.subject === "borrow" && (
          <EarnSortChoices
            side="borrow"
            columns={tables?.borrow.columns ?? []}
            ordering={borrowOrdering}
            onSelect={(next) => {
              setBorrowOrdering(next);
              sortSheet.controller.confirm();
            }}
          />
        )}
      </Sheet>
    </>
  );
}
