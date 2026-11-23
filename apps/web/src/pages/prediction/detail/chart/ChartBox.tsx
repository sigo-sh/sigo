/**
 * ChartBox / ChartPending / ChartEmpty —— 详情图卡的**恒高图区**与它的两种占位（ADR-0065 A-17）。
 *
 * 大佬报的「加载中和加载成功后高度不一致、页面跳动」的落地修法：图区外框由本组件钉死成
 * `CHART_BOX_HEIGHT`，**图 / 加载态 / 空态 / 已结算 Outcome 卡一律塞进同一个盒子**。
 *
 * 🔴 **不是「让占位和图恰好一样高」**——那是巧合式保证，A-15 已经踩过一次。占位高度算得再准，
 * 图例行也只在 3–4 条线时才出，而「这次有几条线」要等数据回来才知道：candidate 腿数不等于
 * 最终线数（没历史的腿会被 `projectProbabilitySeries` 整条剔掉）⇒ 预判必然会错一部分场景。
 * 盒子恒高 + SVG `flex-1` 吃余量，才与内容彻底解耦。
 */
import type { ReactElement, ReactNode } from "react";

import { LogoLoading } from "@sigla/uikit/ui/logo-loading";

import { CHART_BOX_HEIGHT } from "./chartTheme";

/**
 * 恒高图区。`data-testid` 是**判据本身**：两条布局闸（同一面数据落地前后 / 模式之间）量的就是它。
 */
export function ChartBox({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <div style={{ height: CHART_BOX_HEIGHT }} className="flex flex-col" data-testid="chart-box">
      {children}
    </div>
  );
}

/** 盒内居中的虚线框（`ChartPending` / `ChartEmpty` 共用的壳，不导出）。 */
function PlaceholderFrame({
  children,
  testId,
}: {
  readonly children: ReactNode;
  readonly testId?: string;
}): ReactElement {
  return (
    <div
      className="border-border text-muted-foreground rounded-container text-body-lg flex h-full flex-col items-center justify-center gap-1 border border-dashed"
      data-testid={testId}
    >
      {children}
    </div>
  );
}

/**
 * 首份数据还没到。
 *
 * 🔴 **与 `ChartEmpty` 刻意是两个组件**：改动前这里只有一个空态分支，加载中也照样写
 * 「No price history available.」——数据没到却告诉用户「没有历史」。
 *
 * 🔴 testid 不是顺手加的：详情页范围内 `LogoLoading` 已有三处（整页 / 盘口 ladder / 这里），
 * 按 `role="status"` 泛匹配会把另外两处合法的冷启动一起算进来（A-12 时 e2e 当场红过）。
 */
export function ChartPending(): ReactElement {
  return (
    <PlaceholderFrame testId="chart-pending">
      <LogoLoading />
    </PlaceholderFrame>
  );
}

/** 取回来了、就是没有——`children` 是那一句解释。 */
export function ChartEmpty({ children }: { readonly children: ReactNode }): ReactElement {
  return <PlaceholderFrame>{children}</PlaceholderFrame>;
}
