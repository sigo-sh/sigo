// K 线周期 tab（M2）—— 原生 RN 控件驱动图表 resolution（CEX 肌肉记忆），TV 桌面工具栏已藏。
// 布局照 mockup screen-chart.jsx：`5m 15m 1H 4H 1D` 五档常驻 + `More ⌄` 收其余九档。
// 选中的档落在 More 里时，More 直接显示该档（否则用户看不出当前周期）。
import { useLingui } from "@lingui/react/macro";

import type { TradingViewResolution } from "@sigla/charting-library/datafeed";

import { PillTabs, Sheet, useSheet } from "../../../../../ui";
import { KLINE_INTERVALS, OVERFLOW_KLINE_INTERVALS, PRIMARY_KLINE_INTERVALS } from "../intervals";
import { IntervalMoreSheet } from "./IntervalMoreSheet";

interface IntervalTabsProps {
  value: TradingViewResolution;
  onChange: (res: TradingViewResolution) => void;
}

// 档位以 HL interval token（`label`）为键：它是 testID / 读屏名的稳定标识（见 `KlineInterval`）。
const PRIMARY_OPTIONS = PRIMARY_KLINE_INTERVALS.map((interval) => ({
  value: interval.label,
  label: interval.display,
  accessibilityLabel: interval.label,
}));

export function IntervalTabs({ value, onChange }: IntervalTabsProps) {
  const { t } = useLingui();
  const selected = KLINE_INTERVALS.find((interval) => interval.res === value);
  const overflowSelected = OVERFLOW_KLINE_INTERVALS.find((interval) => interval.res === value);
  // More 档位 sheet 由周期条自持（ADR-0233）：周期是本地图表偏好，选中即写、再关。
  const moreSheet = useSheet<TradingViewResolution>();

  return (
    <>
      {/* 稿的周期条容器是 overflowX:auto——窄机或长 locale 下靠横滚兜底，不挤压档位。 */}
      <PillTabs
        options={PRIMARY_OPTIONS}
        value={selected?.label ?? ""}
        onChange={(label) => {
          const next = PRIMARY_KLINE_INTERVALS.find((interval) => interval.label === label);
          if (next !== undefined) onChange(next.res);
        }}
        accessibilityRole="radio"
        size="md"
        mono
        scrollable
        className="flex-1"
        testID="chart-interval"
        overflow={{
          label: t`More`,
          accessibilityLabel: t`More intervals`,
          selected:
            overflowSelected === undefined
              ? undefined
              : {
                  value: overflowSelected.label,
                  label: overflowSelected.display,
                  accessibilityLabel: overflowSelected.label,
                },
          onPress: () => void moreSheet.present(),
        }}
      />
      <Sheet controller={moreSheet} testID="chart-interval-more-native-sheet">
        <IntervalMoreSheet
          value={value}
          onSelect={(res) => {
            onChange(res);
            moreSheet.confirm(res);
          }}
        />
      </Sheet>
    </>
  );
}
