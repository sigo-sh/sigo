import { useState } from "react";

import { DEFAULT_STAKING_PAGE_SIZE } from "./stakingTableView";

/** 每次装配独立持有页码；数据变短夹到有效末页，改尺寸回首页。 */
export function useStakingTablePagination(total: number) {
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_STAKING_PAGE_SIZE);
  return {
    pageIndex: Math.min(pageIndex, Math.max(0, Math.ceil(total / pageSize) - 1)),
    pageSize,
    onPageIndexChange: setPageIndex,
    onPageSizeChange: (size: number) => {
      setPageSize(size);
      setPageIndex(0);
    },
  };
}
