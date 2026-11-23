import type { ReactElement } from "react";
import { Link, useParams } from "@tanstack/react-router";

import {
  PREDICTION_CATEGORY_KEYS,
  TRENDING_CATEGORY_KEY,
  type CategoryNavKey,
} from "@sigla/prediction/shell";
import { Tabs, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { useCategoryLabels } from "./categoryCopy";

/**
 * CategoryNav — prediction 顶部一级分类导航条（ticket 04：category 迁 path）。
 *
 * 视觉照设计稿 `PCTabs`（纯文字 chip、无 icon、选中态下划线、窄屏横向滚动）——用 uikit `Tabs`
 * 的 `trade` 变体承接（底边线 + overflow-x-auto + 隐藏滚动条），**不照搬稿的 inline style**（ADR-0061）。
 *
 * 选中态是 URL **path 段**的投影（ADR-B：category 从 `?category=` 迁 path）：`active` 由路由段驱动
 * `Tabs value`（选中样式），每个 chip 是**真 `<Link>` 锚点**（`asChild`）——原生路由导航、有真 href
 * （SEO + 中键新开），比 Radix `onValueChange` + 命令式 navigate 可靠。Trending = `/prediction`
 * （无 category 段）；换分类 = 换 path ⇒ 天然丢掉旧 `?q=`（新路由无该 search 参），与旧「点 chip 清搜索」同效。
 * 无 TabsContent——网格是页面主体、不是 tab 面板；本条只当路由驱动的分类选择器。
 *
 * **住区块根不住 `browse/`**（ADR-0065 A-14）：详情页也挂这一条 ⇒ 两个面消费，兄弟面禁互引不许
 * `detail/` 引 `browse/`，上提是规则指定的唯一出路。
 *
 * `categoryCopy` 随 A-16.5 **跟着上提到根**：详情页的分类徽标要同一份 `useCategoryLabels()`
 * ⇒ 消费者变成 `browse/` + `detail/` 两个面，不再是当初那个「只有 browse 用、上提即投机」的形态。
 * `predictionCategories`（server-safe 纯数据，路由 `validateSearch` 直接 import）仍留在 `browse/`
 * ——根件引任意后代是规则明文放行的，没有第二个面在用它。
 */
export function CategoryNav({
  active,
}: {
  /**
   * 高亮哪个 chip。**`"none"` = 一个都不高亮**（详情页：它不在任何分类里，高亮谁都是撒谎
   * ——尤其不能拿 event 自身的 category 顶上，那会让从 Trending 点进来的用户以为自己在 Crypto 列表）。
   *
   * 🔴 **刻意不做成可选、也不用 `undefined` 表示「不高亮」**：本组件从前的 `undefined` 是「回落
   * Trending」，若沿用同一个值换新语义，`<CategoryNav active={category} />` 这种写法会**照旧编译通过
   * 而含义静默翻转**（category 为空时从「高亮 Trending」变成「什么都不高亮」）。必传 + 显式第三值 ⇒
   * 每个调用点都被编译期逼着表态；列表页因此写 `category ?? TRENDING_CATEGORY_KEY`。
   */
  active: CategoryNavKey | "none";
}): ReactElement {
  const { locale } = useParams({ from: "/$locale" });
  const labels = useCategoryLabels();

  return (
    // Radix Tabs：`value` 给一个不匹配任何 trigger 的空串 ⇒ 全部未选中（详情页态）。
    <Tabs value={active === "none" ? "" : active} data-testid="prediction-category-nav">
      <TabsList variant="trade">
        <TabsTrigger
          value={TRENDING_CATEGORY_KEY}
          asChild
          data-testid="prediction-category-trending"
        >
          {/* 切分类 = 干净落地：清 q/category（新浏览意图，不带旧搜索/旧迁移桥参）。 */}
          <Link
            to="/$locale/prediction"
            params={{ locale }}
            search={{ q: undefined, category: undefined }}
          >
            {labels[TRENDING_CATEGORY_KEY]}
          </Link>
        </TabsTrigger>
        {PREDICTION_CATEGORY_KEYS.map((key) => (
          <TabsTrigger key={key} value={key} asChild data-testid={`prediction-category-${key}`}>
            <Link
              to="/$locale/prediction/$category"
              params={{ locale, category: key }}
              search={{ q: undefined, type: undefined }}
            >
              {labels[key]}
            </Link>
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
