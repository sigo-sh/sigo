import type { ReactElement } from "react";
import { Plural, Trans } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { ChevronRight, Flame, TrendingUp } from "lucide-react";

import type { HotTopic } from "@sigla/prediction";
import { formatVolume, hotTopicKey } from "@sigla/prediction/shell";

import { useHotTopicLabels } from "./hotTopicCopy";

/** 带火苗的名次上限（照稿前三；官网是全行都带）。 */
const FLAME_RANK_LIMIT = 3;

/**
 * HotTopicsRail — Trending 落地页头条横幅右侧的 **Hot topics 排行**（ADR-0086 / 稿 `HotTopics`）。
 *
 * 每行 = 名次 + 主题名 + `<池内 24h 量> · <池内件数> markets`，前三名带火苗，整行是**跳转链接**
 * （导航捷径，不是过滤器——点它换页，不是把下面的网格滤一遍）。落点两种粒度：一级分类面
 * `/prediction/<面>`，或某面下的一个档 `/prediction/<面>/<档>`（如 `LoL` → esports 面的
 * league-of-legends 档）；两者都走 typed `<Link>`，不手拼字符串。
 *
 * 三条照稿之外、由 ADR 定的展示判据：
 * - 右上角徽标写 **`24h`**、不写官网的 `today`——我们真算的是 `volume24hr`，**文案不能自称一个我们
 *   没算的口径**（D7）。
 * - 标题 `Hot topics` **不可点**：官网它链去 `/predictions?_sort=volume`，Sigla 没有这张 explore 页，
 *   给个假入口更糟（D7）。
 * - 火苗色取语义 token `--warning`，不照搬稿里的 `#F2803C`（ADR-0061：token 优先于像素）。
 * - **只有 hover 态、没有选中态**：稿里那个高亮是「点行 = 过滤当前网格」留下的（`value === it.key`），
 *   而我们的点击语义是**跳页** ⇒ 本栏只在 Trending 出现、任何一行都不可能是「当前页」。照搬那条
 *   高亮 = 一段永远走不到的样式。
 *
 * 出现条件 / 空榜 / 窄屏由调用方（`PredictionPage`）决定——它与头条横幅是**同一份 query 的两半**，
 * 同帧到达 ⇒ 布局一次定死、不产生二段跳（D8）。本组件只管「有这几行时长什么样」。
 */
export function HotTopicsRail({
  topics,
}: {
  /** 已排好序的榜（至多 6 条，由内核派生；壳不重排、不截断）。 */
  readonly topics: readonly HotTopic[];
}): ReactElement {
  const { locale } = useParams({ from: "/$locale" });
  const labels = useHotTopicLabels();
  // 缺展示文案的落点整行不参赛（ADR-0086 D2）——回落成 slug 就是那种读不懂的裸串。这一步今天恒为
  // no-op（`hotTopicCopy.test.tsx` 的 parity 闸保证候选目录里每条都有文案），它接的是将来 registry
  // 加档忘配文案的那一刻：宁可少一行，不渲一行天书。
  const rows = topics
    .map((topic) => ({ topic, label: labels(topic) }))
    .filter((row): row is { topic: HotTopic; label: string } => row.label !== undefined);

  return (
    // `hidden lg:flex` = D8 的「lg 以下整栏不渲」，写在本组件而非调用方：它是这一栏自己的属性
    // （导航捷径、窄屏放不下就该消失），不是某个页面的排版偏好。
    <aside
      className="bg-card rounded-container hidden flex-col px-2 pt-4 pb-2.5 lg:flex"
      data-testid="prediction-hot-topics"
    >
      <div className="flex items-center gap-1.5 px-3 pb-3">
        <TrendingUp className="text-primary size-[15px]" aria-hidden />
        {/* 标题**刻意不是链接**（D7）——Sigla 没有官网那张 explore 页。 */}
        <h2 className="text-foreground text-body-lg m-0 leading-none font-extrabold tracking-[-0.01em] whitespace-nowrap">
          <Trans>Hot topics</Trans>
        </h2>
        {/* 口径徽标：印的就是我们算的那个量（`volume24hr`）。 */}
        <span className="text-muted-foreground text-label ml-auto font-semibold">
          <Trans>24h</Trans>
        </span>
      </div>

      <div className="flex flex-col">
        {rows.map(({ topic, label }, index) => {
          const key = hotTopicKey(topic);
          // 行内容与两种落点无关 ⇒ 抽出来，免得两支 `<Link>` 各写一遍再慢慢分叉。
          const body = (
            <>
              <span className="text-muted-foreground text-label w-3.5 shrink-0 font-mono font-bold tabular-nums">
                {index + 1}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-foreground text-body-lg truncate font-bold">{label}</span>
                <span className="text-muted-foreground text-label font-semibold">
                  {formatVolume(topic.volume24hr)} ·{" "}
                  <Plural value={topic.eventCount} one="# market" other="# markets" />
                </span>
              </div>
              {index < FLAME_RANK_LIMIT && (
                <Flame className="text-warning size-3.5 shrink-0" aria-hidden />
              )}
              <ChevronRight className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
            </>
          );
          // `search`：进落地页时清掉搜索词与类型 pill（这一栏是「换个地方逛」，不是带着当前筛选跳）。
          const shared = {
            search: { q: undefined, type: undefined },
            className:
              "hover:bg-fill flex items-center gap-[11px] rounded-container px-3 py-2.5 transition-colors",
            "data-testid": `prediction-hot-topic-${key}`,
          } as const;

          // 两支 `<Link>` 分开写而非拼一个动态 `to`：typed router 靠字面量 `to` 校验 params 形状，
          // 拼出来的路径它检不了（正是「不手拼字符串」那条的由来）。
          return topic.kind === "facet" ? (
            <Link
              key={key}
              to="/$locale/prediction/$category/$facet"
              params={{ locale, category: topic.surface, facet: topic.facet }}
              {...shared}
            >
              {body}
            </Link>
          ) : (
            <Link
              key={key}
              to="/$locale/prediction/$category"
              params={{ locale, category: topic.surface }}
              {...shared}
            >
              {body}
            </Link>
          );
        })}
      </div>
    </aside>
  );
}
