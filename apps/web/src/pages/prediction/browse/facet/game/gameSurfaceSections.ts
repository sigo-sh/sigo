/**
 * gameSurfaceSections —— 行式赛事面的**两区分流 + 行式区的已完赛过滤**（PRD A3 · 票 08/09）。
 *
 * 两步**有先后**：先按投影后的 `card.kind` 分流成「行式区 / `Futures & props` 方卡区」，**再**只对行式
 * 区那一半施加已完赛过滤 ⇒ 方卡区不受影响。futures 事件同样会 `ended=true`（整届赛事结束后那些盘一样
 * 会翻），过滤**必须**只在分流之后落到 game 那一半上。
 *
 * ⚠️ 这条先后今天由**类型**兜着（`finished` 只声明在 `GamePredictionCardView` 上，非-game 卡取不到它）
 * ⇒ 单测证不了顺序，只证得了「方卡区一张不少」。哪天有第二个 kind 长出同名字段，这里就是唯一的看守点。
 *
 * 判据本身（`card.finished` = `ended || 全部 moneyline 腿 closed`）在 domain，这里只 `filter`——
 * ⛔ 组件里不 `markets.every(...)`。
 *
 * 纯函数、无 React。
 */
import type { GamePredictionCardView, PredictionCardView } from "@sigla/prediction";

export interface GameSurfaceSections {
  /** 行式赛事区的行（已剔已完赛）。 */
  readonly rows: readonly GamePredictionCardView[];
  /** `Futures & props` 方卡区的卡（**不过滤**，见文件头）。 */
  readonly gridCards: readonly PredictionCardView[];
}

/**
 * 卡片流 → 两区（保序，BFF 已按 volume 降序）。
 *
 * 🔴 **滤掉的行不补拉**：候选集是上游一发的窄查询，补拉要多打一趟且会让侧栏计数与面上更难对齐；
 * 已知取舍是「侧栏数 > 面上行数」（LoL 20 → 10）。
 */
export function splitGameSurfaceCards(cards: readonly PredictionCardView[]): GameSurfaceSections {
  const rows: GamePredictionCardView[] = [];
  const gridCards: PredictionCardView[] = [];
  for (const card of cards) {
    if (card.kind !== "game") {
      gridCards.push(card);
      continue;
    }
    // 已完赛的赛事行整行不渲：官网的 FINAL 行是另一套渲染器（赔率栅格整块不出），只在历史周页出现。
    if (!card.finished) rows.push(card);
  }
  return { rows, gridCards };
}
