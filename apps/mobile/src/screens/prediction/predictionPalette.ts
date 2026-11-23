// 多候选行 / 图例的区分色（照设计稿 pred-data.jsx `PRED_PALETTE` 1:1）。
//
// 🔴 取色索引必须用读模型给的 `paletteIndex`（存活腿的 Gamma 原始位次），**不是名次、不是数组下标**：
// 本面接实时价，概率跳动致名次交叉是必然事件，色若绑名次，候选会随行情换色
// （@sigla/prediction CONTEXT.md §paletteIndex）。
//
// 这些是**装饰色**、与主题语义色无关（涨跌/强调各有 token），故住 `fixedColors.predictionSeries` 不进 palette.ts。
import { fixedColors } from "../../ui";

export function outcomeColor(paletteIndex: number): string {
  const size = fixedColors.predictionSeries.length;
  // 负数 / 非整数一律折回合法下标（上游给的是位次，防御性钳制而非信任）。
  const index = ((Math.trunc(paletteIndex) % size) + size) % size;
  return fixedColors.predictionSeries[index];
}
