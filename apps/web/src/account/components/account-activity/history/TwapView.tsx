/**
 * TwapView — 底部账户活动面板的 TWAP tab（设计稿 PCTwapView）。
 *
 * 二级子 tab：Active / History / Fill History。行数据由宿主注入（`AccountActivityData.twap`）、
 * 在 AccountActivityView 里 join 市场并按 Type / Side / Market 筛好（`projectAccountTwap`）；
 * 本组件只渲染与切子 tab——选中哪张子表由宿主视图状态持有（取数按它门控），本组件不自持。
 * 当前账户的取数（History / Fill 只在停在该子表时拉快照 + 订 WS 增量）见 `useOwnAccountActivityData`，
 * 第三方地址（vault）由宿主自己的读模型装出同一形状。
 */
import type { JSX, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import type { AccountTwapProjection } from "@sigla/portfolio";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

import type { AccountActivityTwapData } from "../accountActivityData";
import type { AccountActivityTableSorting } from "../accountActivitySorting";
import { AccountActivityFilteredEmpty } from "../panel/AccountActivityWindow";
import type { AccountActivityTwapSubTab } from "../useAccountActivityViewState";
import { TwapActiveView } from "./twap/TwapActiveView";
import type { TwapActiveRow, TwapFillRow, TwapHistoryRow } from "./twap/twapActivityRows";
import { TwapFillsView } from "./twap/TwapFillsView";
import { TwapHistoryView } from "./twap/TwapHistoryView";

/** 稿 PCTwapView 二级 tab：纯文字、无底线无指示条，选中 = primary + 700，未选 = muted + 500。 */
const SUB_TAB_TRIGGER_CLASS =
  "flex-none px-0 py-0 text-label font-medium data-[state=active]:bg-transparent data-[state=active]:font-bold data-[state=active]:text-primary";

interface TwapViewProps {
  /** 已筛选的三子表。 */
  readonly projection: AccountTwapProjection<TwapActiveRow, TwapHistoryRow, TwapFillRow>;
  /** 选中的子表（宿主视图状态）。 */
  readonly subTab: AccountActivityTwapSubTab;
  readonly onSubTabChange: (subTab: AccountActivityTwapSubTab) => void;
  /** 注入的 TWAP 读（取各子表的首帧加载态）。 */
  readonly data: AccountActivityTwapData;
  /** 某子表有记录但全被筛掉时的「清除筛选」入口。 */
  readonly onClearFilters: () => void;
  /** 第三方地址视角：Active 子表无 Terminate。 */
  readonly readOnly?: boolean;
  /** 三子表各自的表头排序（宿主会话内状态，不持久化）。 */
  readonly sorting: {
    readonly active: AccountActivityTableSorting;
    readonly history: AccountActivityTableSorting;
    readonly fills: AccountActivityTableSorting;
  };
}

export function TwapView({
  projection,
  subTab,
  onSubTabChange,
  data,
  onClearFilters,
  readOnly = false,
  sorting,
}: TwapViewProps): JSX.Element {
  const emptyFor = (table: { readonly isFilteredEmpty: boolean }): ReactNode =>
    table.isFilteredEmpty ? (
      <AccountActivityFilteredEmpty
        testId="twap-filtered-empty"
        model={{ matchingCount: 0, totalCount: 1, hasActiveFilters: true, onClearFilters }}
      />
    ) : undefined;

  return (
    <Tabs
      value={subTab}
      onValueChange={(v) => onSubTabChange(v as AccountActivityTwapSubTab)}
      className="flex h-full min-h-0 flex-col gap-0"
      data-testid="twap-subtabs"
    >
      <TabsList
        className="w-full justify-start gap-4.5 rounded-none bg-transparent px-3 pt-2 pb-1.5"
        data-account-activity-align="content"
      >
        <TabsTrigger value="active" className={SUB_TAB_TRIGGER_CLASS}>
          <Trans>Active</Trans>
        </TabsTrigger>
        <TabsTrigger value="history" className={SUB_TAB_TRIGGER_CLASS}>
          <Trans>History</Trans>
        </TabsTrigger>
        <TabsTrigger value="fills" className={SUB_TAB_TRIGGER_CLASS}>
          <Trans>Fill History</Trans>
        </TabsTrigger>
      </TabsList>
      <TabsContent value="active" className="min-h-0 flex-1">
        <TwapActiveView
          rows={projection.active.visibleRows}
          isLoading={data.active.isLoading}
          filteredEmpty={emptyFor(projection.active)}
          readOnly={readOnly}
          {...sorting.active}
        />
      </TabsContent>
      <TabsContent value="history" className="min-h-0 flex-1">
        <TwapHistoryView
          rows={projection.history.visibleRows}
          isLoading={data.history.isLoading}
          filteredEmpty={emptyFor(projection.history)}
          readOnly={readOnly}
          {...sorting.history}
        />
      </TabsContent>
      <TabsContent value="fills" className="min-h-0 flex-1">
        <TwapFillsView
          rows={projection.fills.visibleRows}
          isLoading={data.fills.isLoading}
          filteredEmpty={emptyFor(projection.fills)}
          {...sorting.fills}
        />
      </TabsContent>
    </Tabs>
  );
}
