import { Trans, useLingui } from "@lingui/react/macro";

import type { StatsBucket } from "@sigla/staking";
import { cn } from "@sigla/uikit";
import { NativeSelect, NativeSelectOption } from "@sigla/uikit/ui/native-select";

import { StakingReadFeedback, type StakingReadState } from "./StakingReadFeedback";
import { StakingTablePagination } from "./StakingTablePagination";
import { pageSlice } from "./stakingTableView";
import type { useValidatorPerformance } from "./useValidatorPerformance";
import { ValidatorTable } from "./ValidatorTable";

const BUCKET_LABELS: Record<StatsBucket, string> = {
  day: "24h",
  week: "7D",
  month: "30D",
  allTime: "All",
};

interface ValidatorPerformanceViewProps {
  readonly view: ReturnType<typeof useValidatorPerformance>;
  readonly pagination: {
    readonly pageIndex: number;
    readonly pageSize: number;
    readonly onPageIndexChange: (index: number) => void;
    readonly onPageSizeChange?: ((size: number) => void) | undefined;
  };
  /** 面板内嵌时的小节标题；全页由 PageHeader 承担，省略 */
  readonly header?: React.ReactNode;
  readonly readState: StakingReadState;
  readonly showYourStake: boolean;
  readonly onSelectValidator?: ((address: string) => void) | undefined;
  readonly viewAllHref?: string | undefined;
}

export function ValidatorPerformanceView({
  view,
  pagination,
  header,
  readState,
  showYourStake,
  onSelectValidator,
  viewAllHref,
}: ValidatorPerformanceViewProps): React.ReactElement {
  const { t } = useLingui();
  const { pageIndex, pageSize } = pagination;
  const safePageIndex = Math.min(
    pageIndex,
    Math.max(0, Math.ceil(view.rows.length / pageSize) - 1),
  );
  const emptyState =
    readState.isError || readState.isLoading ? (
      <StakingReadFeedback
        state={readState}
        loadingMessage={t`Loading validators…`}
        errorMessage={t`Validators are unavailable. Check your connection and try again.`}
      />
    ) : undefined;

  return (
    <>
      <div
        className={cn(
          "flex flex-wrap items-center gap-2",
          header === undefined ? "justify-end" : "justify-between",
        )}
      >
        {header}
        <NativeSelect
          size="sm"
          value={view.bucket}
          aria-label={t`Statistics window`}
          className="bg-background rounded-container text-label h-[30px] min-w-[76px] py-0 shadow-none"
          onChange={(event) => view.setBucket(event.target.value as StatsBucket)}
        >
          {view.buckets.map((value) => (
            <NativeSelectOption key={value} value={value}>
              {BUCKET_LABELS[value]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      <div className="mt-3">
        <ValidatorTable
          rows={pageSlice(view.rows, safePageIndex, pageSize)}
          sort={view.sort}
          onSortChange={view.onSortChange}
          showYourStake={showYourStake}
          onSelectValidator={onSelectValidator}
          emptyState={emptyState}
        />
      </div>
      <div className="flex items-center justify-end gap-3">
        {viewAllHref !== undefined && (
          <a href={viewAllHref} className="text-primary text-label mr-auto pt-2 hover:underline">
            <Trans>View All</Trans>
          </a>
        )}
        <StakingTablePagination
          {...pagination}
          pageIndex={safePageIndex}
          total={view.rows.length}
        />
      </div>
    </>
  );
}
