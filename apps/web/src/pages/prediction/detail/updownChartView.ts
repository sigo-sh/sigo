/**
 * updownChartView —— updown 详情页**跟着用户走的那些视图态**的词汇表 + URL 归一化
 * （票 07 起：`Price | Prob` 视图档；Addendum 12 追加：Up/Down 选侧）。
 *
 * 为什么这些档非得进 URL：切窗是**真路由导航**（D1）⇒ 页内 state 会在跨窗时丢
 * （`keepPreviousData` 之后同一路由内的切窗已不再重挂，但从 `Past▾` 跳远窗、刷新、分享链接
 * 仍然会丢）。而 D3 让「过去窗的 Price 档 = Outcome 卡」——逐个回看历史窗时用户会被迫每页
 * 重点一次 Prob（US 23）；选侧同理：他正在看 Down 的盘口，切下一窗不该被打回 Up。
 * 进 search 参与 D1 的「URL 诚实」同一条原则，顺带让刷新与分享都不丢（US 24）。
 *
 * server-safe 纯数据（无 JSX / 无 Lingui / 无 `@sigla/prediction` 门）——路由 `validateSearch`
 * 直接 import（同 `browse/predictionSearch` 先例）。
 */

/** 图表卡的视图两档：`price`（标的价怎么走，**默认**）/ `prob`（市场怎么定价）。US 21/22。 */
export type UpDownChartView = "price" | "prob";

/** 用户点选的那一侧：`up`（**默认**）/ `down`。票据与盘口共读它（官网实测两处联动）。 */
export type UpDownSide = "up" | "down";

/**
 * 详情路由的 search 形状。**住这里不住路由文件**：切窗时每一格都要把它原样转发过去
 * （chip / pill / 下拉条目 / `Go to live market`），那些渲染件不该 import 路由模块
 * （路由 → lazy → 页面组件，反向引会成环）。
 *
 * 🔴 键必须**可选**（`view?:`）：TanStack 按 search 类型判 `<Link>` 的 `search` 参必填与否——写成
 * 必填键会让**全仓每一处指向详情页的 `<Link>`**（卡片 / 持仓 / 历史 / 两条 redirect）都被要求显式
 * 传 search，而它们与视图档毫无关系。
 *
 * 🔴 值域**同时收 `undefined`**（不是纯 `view?: "prob"`）：父路由 `/$locale` 没有 `validateSearch`
 * ⇒ 它的 search 就是**生的 URL 参**，而子路由的校验结果是**合并**上去的（`{...父, ...子}`）。
 * 子路由不显式给出 `view: undefined`，一个非法值（`?view=bogus`）就会从父那一层活着穿到组件里
 * ——实测：`ToggleGroup` 两档同时熄灭（e2e「非法值回落默认 Price 档」抓到的正是这一条）。
 *
 * 🔴 **非默认值才有资格进 URL**（`"prob"` / `"down"`）：默认档不落参，可分享链接里没有
 * `?view=price&side=up` 这种噪音，而「非法值回落默认」与「默认值不写」恰是同一条规则的两面。
 */
export interface UpDownMarketSearch {
  readonly view?: "prob" | undefined;
  readonly side?: "down" | undefined;
}

/**
 * 生 search 对象 → 归一化 search 态。**这是全壳唯一那道闸**（路由 `validateSearch` 就是它）：
 * 读（URL 里那些未知值）与写（用户点了哪一档）走同一个函数，规则出现两次就会有一次先漂。
 *
 * 🔴 每个键都**恒出现在返回值里**（默认值给 `undefined` 而不是省掉这个键）：省掉它，父路由
 * 那一层的生参就会盖过校验结果。TanStack 序列化时会丢弃 `undefined` ⇒ URL 仍然干净。
 */
export function upDownMarketSearch(search: unknown): UpDownMarketSearch {
  const raw =
    typeof search === "object" && search !== null ? (search as Record<string, unknown>) : {};
  return {
    view: raw["view"] === "prob" ? "prob" : undefined,
    side: raw["side"] === "down" ? "down" : undefined,
  };
}

/** search 态 → 要渲哪一档（默认 `price`）。**默认档这个事实也只写在本文件里**。 */
export function resolveUpDownChartView(search: UpDownMarketSearch): UpDownChartView {
  return search.view ?? "price";
}

/** search 态 → 选中哪一侧（默认 `up`）。 */
export function resolveUpDownSide(search: UpDownMarketSearch): UpDownSide {
  return search.side ?? "up";
}

/**
 * 写路径：换视图档 / 换选侧，**其余键原样保留**。
 *
 * 两个写函数都绕回上面那个归一化器 ⇒ 「默认值不落 URL」只实现了一次。别改成手写对象字面量：
 * 那等于把同一条规则抄第二遍（票 07 的原始形态就因此把另一个键抹掉过）。
 */
export function withUpDownChartView(
  search: UpDownMarketSearch,
  view: UpDownChartView,
): UpDownMarketSearch {
  return upDownMarketSearch({ ...search, view });
}

export function withUpDownSide(search: UpDownMarketSearch, side: UpDownSide): UpDownMarketSearch {
  return upDownMarketSearch({ ...search, side });
}
