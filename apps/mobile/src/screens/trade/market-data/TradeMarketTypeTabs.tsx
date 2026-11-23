import { useLingui } from "@lingui/react/macro";

import {
  selectTradeTargetKind,
  useTradeTargetKind,
  type TradeTargetKind,
} from "../../../platform/market-picker/tradeTarget";
import { LineTabs } from "../../../ui";

// 顶栏一级模式 tab 走 `lg` 档（18px/800）。稿 screen-trade.jsx 写 17、screen-markets.jsx 写 18——
// 同一语义元素的 1px 是稿自身漂移，两屏统一取 18，不为它再开一档。
//
// 🔒 稿 screen-trade.jsx:517 的第三档 `HIP3` **本轮刻意不做**（SIGLA-585 裁决④）：本票只做头部
// 对齐，多开一档市场类型是产品面决策（第三档要收哪些 dex、默认选中哪个、与 picker 现有 dex 分类
// 如何分工），没有产品确认就不开。HIP3 归后续票。
//
// ⚠️ 注意它**不是**新的 `TradeTargetKind`：HIP-3 市场本就是 perps，coin 形态 `{dex}:{coin}`
// （`PerpMarket`），是不是 HIP-3 由实体的 `isMainDex` 直接判（picker 的 `isHip3` 同源），
// 故第三档只是 perps 上的一层筛选，深链与 target store 都不必长第三支。
//
// 稿 screen-trade.jsx:586-588 的头部 Tag 第三档 `HIP-3` 已落地（SIGLA-690），与本文件这档 tab 无关。
export function TradeMarketTypeTabs() {
  const { t } = useLingui();
  const targetKind = useTradeTargetKind();
  const options: ReadonlyArray<{ value: TradeTargetKind; label: string }> = [
    { value: "perp", label: t`Perps` },
    { value: "spot", label: t`Spot` },
    { value: "outcome", label: t({ message: "Outcome", context: "market-kind" }) },
  ];

  return (
    <LineTabs
      options={options}
      value={targetKind}
      onChange={selectTradeTargetKind}
      size="lg"
      testID="trade-market-kind"
    />
  );
}
