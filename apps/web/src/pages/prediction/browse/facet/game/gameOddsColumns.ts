/**
 * gameOddsColumns —— 行式赛事卡三档赔率栅格的**列名册 + 几何 + 组级置灰判据**（PRD D1/D2，票 03）。
 *
 * 组头与行体**共用这一份**：列名恰好落在自己那列上方靠的就是同一组 `flex` 比例，稿把这条写在几何常量
 * 旁边，两处各写一份必漂。
 *
 * 表头文案是壳内常量字典（PRD L2）——三档表头**每组重复渲一次**（滚到页面中部仍知道每列是什么），
 * 复用区块根那份 `useGameOddsTierLabels()`（详情页三档行同源），不在每个组头里各写一遍 `<Trans>`。
 */
import type { GameOddsTier, GamePredictionCardView } from "@sigla/prediction";

/** 列 key **就是** domain 的档 key（`gameOddsCopy` 的词表按它索引）——本面不另立一套同值联合。 */
export type GameOddsColumnKey = GameOddsTier;

/**
 * 窄屏**逐档丢最右列**的两道阈值（票 10，稿 `sp2Markets`：board ≥620 三档 / ≥470 两档 / 其余只剩
 * MONEYLINE）。`board` = 主栏容器（`GameSurface` 上的 `@container/board`），与稿的 `bw` 同一个量。
 *
 * 🔴 判据是 **CSS `@container`**（本仓首次用），⛔ 不是 JS 量宽、⛔ 也不是视口断点：
 * - `ResizeObserver`：本壳是带 prerender 的静态 SPA，首帧量不到宽度 ⇒ hydrate 时会**抖一次列数**；
 * - 视口断点：board 今天确实是 `min(vw,1300) − 266` 的线性函数（G17 §2 八点实测），但侧栏宽度
 *   或顶栏一改即全线失效——那是把别人的布局常量抄进本文件。
 *
 * ⚠️ Tailwind 的 `@max-[Npx]` = `width < N` ⇒ 阈值恰好落在「≥N 出该列」这一侧，与稿逐字同口径。
 */
const DROP_BELOW_TWO_COLUMNS = "@max-[470px]/board:hidden";
const DROP_BELOW_THREE_COLUMNS = "@max-[620px]/board:hidden";

/**
 * **战绩与 SPREAD 同档掉**（稿 `compact = bw < 470`）：窄屏优先保「队名 + 主档赔率可点」。
 *
 * 已知取舍：G3 定的「战绩 `0-0` 视同无、整格不印」那条降级形态在窄屏不可见——战绩是辅助信息。
 * 队名 / 比分 / live 点 / 队标**恒在**，一个都不丢。
 */
export const GAME_ROW_RECORD_DROP = DROP_BELOW_TWO_COLUMNS;

/**
 * 三列的名册、列宽比例（稿 `SP2_COLS`：ml 1.06 / spread 1 / total 1——MONEYLINE 略宽是因为它印的是
 * 队短名，另外两列印的是短标签）与**窄屏丢列的容器查询**。
 *
 * 🔴 `drop` 住在名册里而不是各渲染点各写一份：组头表头与行内格子**照同一份名册 `map`**，丢列因此
 * 是「同一个数组的同一个字段」——表头与格子**结构性地**不可能对不上，不需要第二处判据（稿的
 * `mkts` 数组同时驱动 `OddsGrid` 与 `SP2Section`，同一条保证）。
 *
 * ⚠️ 名册序 = 视觉从左到右，也是丢列的倒序。
 */
export const GAME_ODDS_COLUMNS = [
  { key: "moneyline", grow: "grow-[1.06]", drop: "" },
  { key: "spread", grow: "grow", drop: DROP_BELOW_TWO_COLUMNS },
  { key: "total", grow: "grow", drop: DROP_BELOW_THREE_COLUMNS },
] as const satisfies readonly {
  readonly key: GameOddsColumnKey;
  readonly grow: string;
  readonly drop: string;
}[];

/** 名册里的一项（组头与行体都整项收，不拆成平行的几个 prop）。 */
export type GameOddsColumn = (typeof GAME_ODDS_COLUMNS)[number];

/**
 * 赔率栅格外壳的几何（稿 `sp2OddsW` / `sp2OddsMin`）——**随可见列数一起退**：
 * 三档 `354 / 186`、两档 `234 / 132`、一档 `114 / 74`。三列可以一起压窄、但不许压没。
 *
 * 🔴 基线（无容器查询命中时）是**三档那一档**：丢列走 `@max-*`，几何若反过来写成 `@min-*` 打底一档，
 * 一旦这两个件被渲在 `board` 容器之外（组件测 / 将来别的容器），就会变成「三列全在、槽只有 114」。
 * 两处同向 ⇒ 缺容器时退化成完整形态。
 *
 * ⚠️ 一档的 `min-w-[74px]` 不是装饰：board 320（G17 D5 的底线，再窄是存量横滚）时
 * `队名 168 + 栅格 74 + 间距 26 = 268 ≤ 282`——沿用三档的 186 会**新引入**一段横滚。
 */
export const GAME_ODDS_GRID_SHELL =
  "flex min-w-[186px] shrink grow-0 basis-[354px] gap-1.5 @max-[620px]/board:min-w-[132px] @max-[620px]/board:basis-[234px] @max-[470px]/board:min-w-[74px] @max-[470px]/board:basis-[114px]";

/**
 * 组头里**一格列名**的排版（全大写是 CSS 的结果不是文案）。住这里是因为它与 `GAME_ODDS_COLUMNS` 的
 * `grow` / `drop` 一起才凑成一列——真组头（`GameRowSection`）与加载骨架（`GameRowSkeleton`）照同一份
 * 渲，⛔ 别在任一处再抄一遍。文字色留给调用方（组级缺档置灰是真组头独有的判据，骨架无数据可判）。
 */
export const GAME_ODDS_HEADER_CELL =
  "min-w-0 basis-0 truncate text-center text-caption font-bold tracking-[0.06em] uppercase";

/** 一列在**一张卡**上有没有内容（缺档的那一列每行独立印 `—`，PRD D4）。 */
export function hasOddsColumn(card: GamePredictionCardView, key: GameOddsColumnKey): boolean {
  switch (key) {
    case "moneyline":
      return true;
    case "spread":
      return card.spread !== null;
    case "total":
      return card.total !== null;
  }
}

/**
 * **组级缺档 ⇒ 该列表头置灰**（PRD D2 修订①）：整组每一行都缺该档时，只把表头文字调灰——
 * **列仍在、列宽不变**。⛔ 不做「整列不渲」：那会让相邻组的列宽不一致，行与行读起来是错位的。
 *
 * 判据落壳（domain 不认识「组」这个概念）。空组不存在（组从数据派生），故 `cards` 恒非空。
 */
export function resolveDimmedOddsColumns(
  cards: readonly GamePredictionCardView[],
): readonly GameOddsColumnKey[] {
  return GAME_ODDS_COLUMNS.map((column) => column.key).filter(
    (key) => !cards.some((card) => hasOddsColumn(card, key)),
  );
}
