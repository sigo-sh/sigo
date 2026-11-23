// 图表设置 sheet —— mockup screen-chart.jsx 的周期条右端只有**一枚 sliders 图标**，
// 图表上下没有任何常驻控件带。我方比稿多出的三样（图表类型宽按钮 / Indicators 按钮 /
// 绘图工具行）全部收进这里：视觉照稿，能力一条不减（SIGLA-477 / 478 / 480 原样可达）。
//
// 稿那枚图标点开的是 **Trade settings**（下单模式/确认/滑点）；我方改成 **Chart settings**——
// 交易设置在 Trade 面已有唯一入口，两处入口会让同一偏好有两个改法。
//
// sheet 归属（ADR-0233）：本 sheet 由 `KlineChart` 持有；Chart type / Indicators 是本 body 里声明的子 sheet，
// 叠放在本 sheet 之上，确认 / 取消后回到本 sheet（行上的值随之更新）。绘图工具点选后整张关闭（要回图上画）。
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Icon, SettingsGroup, SettingsRow, Sheet, SheetHeader, useSheet } from "../../../../ui";
import { useChartTypeLabels } from "./chart-type/chartTypeLabels";
import { ChartTypeSheet } from "./chart-type/ChartTypeSheet";
import type { ChartType } from "./chartControls";
import type { ChartStudyController } from "./chartStudyController";
import type { ChartDrawingController } from "./drawing-bridge/chartDrawingController";
import { DrawingToolbar } from "./drawing-bridge/DrawingToolbar";
import { IndicatorsSheet } from "./IndicatorsSheet";
import { useChartStudyState } from "./useChartStudyState";

export interface ChartSettingsSheetProps {
  readonly chartType: ChartType;
  readonly onChartType: (type: ChartType) => void;
  readonly studyController: ChartStudyController;
  readonly drawingController: ChartDrawingController;
  /** 关闭整张图表设置（绘图工具点选后回图上画）。 */
  readonly onClose: () => void;
}

export function ChartSettingsSheet({
  chartType,
  onChartType,
  studyController,
  drawingController,
  onClose,
}: ChartSettingsSheetProps) {
  const colors = useThemeColors();
  const { t } = useLingui();
  const labels = useChartTypeLabels();
  const studyState = useChartStudyState(studyController);
  const indicatorCount = Object.keys(studyState.entities).length;
  const chartTypeSheet = useSheet<ChartType>();
  const indicatorsSheet = useSheet();

  const chevron = <Icon name="chevron-forward" size={16} color={colors.text3} />;
  const value = (text: string, testID: string) => (
    <View className="flex-row items-center gap-1">
      <Text testID={testID} className="text-body font-semibold text-muted-foreground">
        {text}
      </Text>
      {chevron}
    </View>
  );

  return (
    <View testID="chart-settings-sheet">
      <SheetHeader title={<Trans>Chart settings</Trans>} />
      <View className="px-5">
        <SettingsGroup>
          <SettingsRow
            testID="chart-settings-chart-type"
            accessibilityRole="button"
            accessibilityLabel={t`Chart type`}
            label={t`Chart type`}
            control={value(labels[chartType], `chart-settings-chart-type-value-${chartType}`)}
            onPress={() => void chartTypeSheet.present()}
          />
          <SettingsRow
            testID="chart-settings-indicators"
            accessibilityRole="button"
            accessibilityLabel={t`Indicators`}
            accessibilityState={{ disabled: !studyState.isReady }}
            label={t`Indicators`}
            control={value(String(indicatorCount), "chart-settings-indicators-value")}
            onPress={studyState.isReady ? () => void indicatorsSheet.present() : undefined}
          />
        </SettingsGroup>

        <View className="mt-5">
          <Text className="mb-2 text-caption font-bold uppercase tracking-wider text-text-3">
            {t`Drawing tools`}
          </Text>
          <DrawingToolbar controller={drawingController} className="" onAction={onClose} />
        </View>
      </View>
      <Sheet controller={chartTypeSheet} testID="chart-type-native-sheet">
        <ChartTypeSheet
          value={chartType}
          onSelect={(type) => {
            onChartType(type);
            chartTypeSheet.confirm(type);
          }}
        />
      </Sheet>
      <Sheet controller={indicatorsSheet} size="large" testID="indicators-native-sheet">
        <IndicatorsSheet controller={studyController} />
      </Sheet>
    </View>
  );
}
