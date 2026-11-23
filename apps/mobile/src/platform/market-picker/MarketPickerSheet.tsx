// 选币 sheet —— 统一市场列表（`MarketList`）的 sheet 容器用法（spec §9）。由打开它的面持有（ADR-0233）：
//   const picker = useMarketPicker({ keepSurface });   // 触发点 `picker.open()`（选中后的切换 / 导航见该 hook）
//   <MarketPickerSheet picker={picker} />               // 就地声明
// 打开即分类全表（自选 / All / Crypto … + 搜索框），不是搜索空态涨跌榜。选中 = 确认本次请求
// （结果恰好结算一次，连点两行不会重复选择）。标题栏（Markets + 关闭 ✕）画在 `MarketList` 的 sheet 分支。
import { Sheet } from "../../ui";
import { MarketList } from "./MarketList";
import { useActiveTradeSurfaceTarget } from "./useActiveTradeSurfaceTarget";
import type { MarketPicker } from "./useMarketPicker";

export function MarketPickerSheet({ picker }: { readonly picker: MarketPicker }) {
  return (
    <Sheet controller={picker.controller} size="large" testID="market-picker-native-sheet">
      <MarketPickerBody onSelect={picker.controller.confirm} />
    </Sheet>
  );
}

function MarketPickerBody({
  onSelect,
}: {
  readonly onSelect: Parameters<typeof MarketList>[0]["onSelect"];
}) {
  const activeTarget = useActiveTradeSurfaceTarget();
  return <MarketList container="sheet" onSelect={onSelect} activeTarget={activeTarget} />;
}
