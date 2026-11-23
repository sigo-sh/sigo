/**
 * 数据块的新鲜度表达（ADR-0324，SIG-69）。壳只表达，不判时：态来自 headless 的 `freshness`。
 *
 * 语义映射（两壳同一套，SIG-70 照此对齐）：
 * - `fresh`：无任何标记，原样渲染；
 * - `stale`：内容弱化（单值：不透明度 60%、涨跌色失效；整块：只降非交互内容的不透明度）+ `--warning` 时钟图标，文案「Delayed」；
 * - `lost`：内容同样弱化 + `--destructive` 警示图标，文案「Live updates lost」。
 * 颜色只给状态图标（设计系统「颜色只为数据服务」），数值本身退回中性弱化，不另造视觉语言。
 *
 * - {@link FreshnessMark}：单值（表格单元格、行情条数字），图标跟在值后面；
 * - {@link FreshnessFrame}：整块（账户摘要、余额表），块顶一行轻提示 + 块内容弱化。
 */
import type { ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";
import { AlertTriangle, Clock } from "lucide-react";

import type { FeedFreshness } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";
import { Tooltip } from "@sigla/uikit/ui/tooltip";

/** 单值弱化：数字退回中性弱化色，原涨跌色失效，避免过期的「红 / 绿」被当成实时。单值内不放可点元素。 */
const DIM_CLASS = "!text-muted-foreground [&_*]:!text-muted-foreground opacity-60";

/**
 * 整块弱化：块里有 Send / Repay 等可点入口，不能整块压灰（会像禁用）。只降非交互叶子的不透明度，
 * 不强制颜色——见 `global.css` 的 `freshness-dim-content`。
 */
const FRAME_DIM_CLASS = "freshness-dim-content";

function useFreshnessCopy(freshness: Exclude<FeedFreshness, "fresh">) {
  const { t } = useLingui();
  return freshness === "lost"
    ? {
        label: t`Live updates lost`,
        hint: t`Live updates lost. Showing the last known value.`,
      }
    : { label: t`Delayed`, hint: t`Data may be out of date. Refreshing…` };
}

function StatusIcon({ freshness }: { readonly freshness: Exclude<FeedFreshness, "fresh"> }) {
  const { label, hint } = useFreshnessCopy(freshness);
  const lost = freshness === "lost";
  const Icon = lost ? AlertTriangle : Clock;
  return (
    <Tooltip content={hint}>
      <span role="img" aria-label={label} className="inline-flex shrink-0">
        <Icon
          aria-hidden="true"
          className={cn("size-3", lost ? "text-destructive" : "text-warning")}
        />
      </span>
    </Tooltip>
  );
}

interface FreshnessMarkProps {
  readonly freshness: FeedFreshness;
  readonly children: ReactNode;
  readonly className?: string;
}

/*
 * 两个组件的树形在三态间恒定（外层 + 内容层 + 可选的图标 / 提示）：fresh 时外层与内容层用 `display: contents`
 * 不参与布局，等同原样渲染。若 fresh 直接回 children、非 fresh 才包一层，态一翻转 React 就按新父节点
 * 整棵卸载重挂 children——打开中的下拉 / 输入草稿 / 焦点随一次断流丢掉。
 */
export function FreshnessMark({ freshness, children, className }: FreshnessMarkProps) {
  const fresh = freshness === "fresh";
  return (
    <span
      data-freshness={freshness}
      className={fresh ? "contents" : cn("inline-flex items-center gap-1", className)}
    >
      <span className={fresh ? "contents" : DIM_CLASS}>{children}</span>
      {fresh ? null : <StatusIcon freshness={freshness} />}
    </span>
  );
}

interface FreshnessFrameProps {
  readonly freshness: FeedFreshness;
  /** 提示行文案：`stale` / `lost` 各一句，说清影响（调用方走 i18n）。 */
  readonly notice: { readonly stale: string; readonly lost: string };
  readonly children: ReactNode;
  readonly className?: string;
}

export function FreshnessFrame({ freshness, notice, children, className }: FreshnessFrameProps) {
  const fresh = freshness === "fresh";
  return (
    <div
      data-freshness={freshness}
      className={fresh ? "contents" : cn("flex min-h-0 flex-1 flex-col", className)}
    >
      {fresh ? null : (
        <div
          role="status"
          data-testid="freshness-notice"
          className="text-label text-muted-foreground flex items-center gap-1.5 px-3 py-1"
        >
          <StatusIcon freshness={freshness} />
          <span>{freshness === "lost" ? notice.lost : notice.stale}</span>
        </div>
      )}
      <div className={fresh ? "contents" : cn("flex min-h-0 flex-1 flex-col", FRAME_DIM_CLASS)}>
        {children}
      </div>
    </div>
  );
}
