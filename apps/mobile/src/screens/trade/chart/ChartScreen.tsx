// 行情详情屏（mobile-chart feature）—— 只读看盘，按市场类型分流到 perps / spot 两个面。
// 判别用的是 Trade tab 同一个 `tradeTarget` store：交易页与看图页永远指着同一个市场
// （HL 是单账户挂一切，市场层按 coin 语法切——见根 CLAUDE.md「决定交易页形状的协议事实」）。
// 呈现方式（push 屏 / 搜索打开的全屏 sheet）只换外壳，内容逐项相同（SIGLA-2082，见 `ChartPresentation`）。
import { useTradeTargetKind } from "../../../platform/market-picker/tradeTarget";
import { PUSH_PRESENTATION, type ChartPresentation } from "./ChartPresentation";
import { PerpsChartSurface } from "./PerpsChartSurface";
import { SpotChartSurface } from "./SpotChartSurface";

export function ChartScreen({
  presentation = PUSH_PRESENTATION,
}: {
  readonly presentation?: ChartPresentation;
}) {
  const targetKind = useTradeTargetKind();
  return targetKind === "spot" ? (
    <SpotChartSurface presentation={presentation} />
  ) : (
    <PerpsChartSurface presentation={presentation} />
  );
}
