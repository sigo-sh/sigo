/**
 * TradeChartHost —— 跨 kind 常驻的 TradingView 宿主（ADR-0085 D7）。
 *
 * 哑组件：不认识 perp / spot / outcome，只把壳局部 store 里当前发布的符号与叠加层
 * 喂给 widget。它的 React 树位置必须恒定——iframe 一旦 reparent 就重载，所以**同一时刻只准挂一份**
 * （`ResponsiveTradeLayout` 的固定 chart 槽），且不能被 kind / layout mode 分支包住。
 */
import { useState, type JSX } from "react";

import { useCandleColors } from "@sigla/trade-settings";
import { LazyTradingViewKlineWidget, TradingViewLoading } from "@sigla/widgets/tradingview";

import { useLocaleLang } from "@/platform/i18n/localeStore";
import { useThemeStore } from "@/platform/theme/theme";

import {
  publishTradeChartChrome,
  usePublishTradeChartRoot,
  useTradeChartSpec,
} from "../tradeSurfaceStore";

export function TradeChartHost(): JSX.Element {
  const [chartRoot, setChartRoot] = useState<HTMLDivElement | null>(null);
  const theme = useThemeStore((s) => s.theme);
  const lang = useLocaleLang();
  const candleColors = useCandleColors();
  const spec = useTradeChartSpec();

  usePublishTradeChartRoot(chartRoot);

  return (
    <div ref={setChartRoot} className="relative h-full w-full">
      {spec === null ? (
        // 等符号发布（perp 要等 HL `meta` 回来）这一段，与 chunk 加载 / widget 未就绪
        // 共用同一张占位卡片——三态在用户眼里是同一件事，分开做必然漂。
        <TradingViewLoading />
      ) : (
        <LazyTradingViewKlineWidget
          // lang 是唯一保留的重建轴：TV `locale` 只能构造期给，v27 无 in-place API；
          // 切语言极低频，重建可接受（ADR-0085 D1 已知取舍）。
          key={lang}
          {...spec}
          onChromeChange={publishTradeChartChrome}
          theme={theme}
          candleColors={candleColors}
          lang={lang}
        />
      )}
    </div>
  );
}
