/**
 * positionsSummary — `PredictionAccount` 全部持仓的聚合投影（喂三张统计卡）。
 *
 * 见 CONTEXT.md §PredictionPositionsSummary + ADR-0065 Addendum 6 I-4。
 * 落 domain 而非组件：`Σ` 是单聚合业务派生，不是格式化（CLAUDE.md「派生别在组件/hook 里裸算」）。
 *
 * **本投影刻意不叫 `Portfolio`**——但理由今天只剩一条半，别照旧读：
 * - ~~不含现金（Cash 要 L2 鉴权，Phase-2b）~~ **已被证伪**：pUSD 余额链上 `balanceOf` 免鉴权、任意地址
 *   可查（见 `usePusdBalance` 头注）⇒ 「持仓 + 现金」这个量今天**拿得到**，它就是本文件下方的
 *   `projectPredictionPortfolio`（ADR-0065 Addendum 19）。本投影仍不叫那个名，是因为它**只**聚合
 *   `/positions`，与现金异源异时刻——两者必须分得开。
 * - `contexts/portfolio` 是另一个 context（决策 4 明写「不并 portfolio」），占名会诱导将来的人去合并
 *   ⇒ 下方那个函数因此叫 `projectPrediction**Portfolio**`，前缀不可省。
 *
 * **三个数与表格逐行 `Σ` 同源同时刻**——都来自同一份 `/positions` 响应，**不调 `/value`**：
 * 一个数一个源，第二真相源迟早与行内数打架。
 */
import BigNumber from "bignumber.js";

import type { PredictionPosition } from "../../entities/PredictionPosition";

export interface PredictionPositionsSummary {
  /** `Σ currentValue`（**市值口径**，全按中价/结算价标记）。 */
  readonly positionValue: BigNumber;
  /** `Σ cashPnl` = **未实现**盈亏（实测 `cashPnl ≡ currentValue − initialValue`，不含已实现）。 */
  readonly unrealizedPnl: BigNumber;
  /**
   * 未实现盈亏率（**百分数单位**，与行内 `percentPnl` 同单位：`1.4` = +1.4%）。
   * 无成本可摊（`Σ initialValue = 0`，如空集 / 全 0 成本）→ `null`，**不是 0**：
   * 「没有比率」与「比率是 0」是两回事，渲 0% 是编造。
   */
  readonly unrealizedPnlPercent: BigNumber | null;
  /** `Σ realizedPnl` = **已实现**盈亏（与 `unrealizedPnl` 是互斥的另一半）。 */
  readonly realizedPnl: BigNumber;
}

/**
 * 聚合全集持仓 → 统计卡读数。全程 BigNumber。
 *
 * 🔴 **% 的口径 = `Σ cashPnl ÷ Σ initialValue × 100`**，**不是**对行内 `percentPnl` 取平均：
 * 后者是错的口径（每行的分母不同，平均一堆比率没有意义——$1 亏光的仓和 $100 万赚 1% 的仓会等权）。
 * 也**不得**忘了结果本身已是百分数单位（同行内 `percentPnl`），下游不许再 ×100。
 *
 * @param positions **全集**（`fetchPositions` 已续拉至不满）——非当前页、非筛选后子集：
 *   卡是账户口径、表是视图口径（04 的筛选不改这三个数）。
 */
export function projectPositionsSummary(
  positions: readonly PredictionPosition[],
): PredictionPositionsSummary {
  let positionValue = new BigNumber(0);
  let unrealizedPnl = new BigNumber(0);
  let realizedPnl = new BigNumber(0);
  let totalCost = new BigNumber(0);

  for (const position of positions) {
    positionValue = positionValue.plus(position.currentValue);
    unrealizedPnl = unrealizedPnl.plus(position.cashPnl);
    realizedPnl = realizedPnl.plus(position.realizedPnl);
    totalCost = totalCost.plus(position.initialValue);
  }

  return {
    positionValue,
    unrealizedPnl,
    // 空集 / 零成本 → null（守 `x ÷ 0` = Infinity、`0 ÷ 0` = NaN 泄漏到 UI）。
    unrealizedPnlPercent: totalCost.isZero() ? null : unrealizedPnl.dividedBy(totalCost).times(100),
    realizedPnl,
  };
}
