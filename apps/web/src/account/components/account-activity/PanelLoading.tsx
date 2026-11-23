/**
 * PanelLoading — 账户活动面板首屏取数（React Query isLoading）时的 loading 占位。
 * jojo 稿 10-04：6 行表格骨架（行高 32、内距同表格单元格 px-3），各格宽度错落，
 * 读作「表格在加载」而非「确无数据」；交易页与 Portfolio 共用同一面板，同一份占位。
 *
 * 落 trade 区块根：被 positions/open-orders/history 等多个兄弟面共享，按 ADR-0053
 * 上提到最近共同祖先，避免兄弟面互引。
 */
import type { JSX } from "react";
import { useLingui } from "@lingui/react/macro";

import { Skeleton } from "@sigla/uikit/ui/skeleton";

interface PanelLoadingProps {
  /** 供测试/定位的 data-testid（各视图传自己的前缀，如 positions-loading）。 */
  readonly testId?: string;
}

const ROW_COUNT = 6;
const CELL_BASE_WIDTHS = [40, 64, 52, 72, 48, 60];

// 稿的错落公式：每格宽在 40%~80% 间按行列偏移，避免整齐竖条纹。
const SKELETON_ROWS = Array.from({ length: ROW_COUNT }, (_, row) => ({
  id: `row-${row}`,
  cells: CELL_BASE_WIDTHS.map((base, col) => ({
    id: `cell-${col}`,
    width: `${((base + row * 7 * (col + 1)) % 40) + 40}%`,
  })),
}));

export function PanelLoading({ testId }: PanelLoadingProps): JSX.Element {
  const { t } = useLingui();
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={t`Loading`}
      className="flex flex-col pt-1"
      data-testid={testId}
    >
      {SKELETON_ROWS.map((row) => (
        <div key={row.id} className="flex h-8 items-center gap-6 px-3">
          {row.cells.map((cell) => (
            <span key={cell.id} className="flex min-w-0 flex-1">
              <Skeleton className="h-3" style={{ width: cell.width }} />
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}
