import { Alert, Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { capsuleShape, Icon } from "../../../../../ui";
import type { ChartDrawingController } from "./chartDrawingController";
import { useChartDrawingState } from "./useChartDrawingState";

// 三颗按钮 48 高（≥ HIG 最小触达 44，SIGLA-1412），胶囊（ADR-0203 决策 5）。
const TOOLBAR_BTN_SHAPE = capsuleShape(48);

interface DrawingToolbarProps {
  readonly controller: ChartDrawingController;
  /** 容器外边距——图表下常驻时用默认值；进「图表设置」sheet 时由调用方收窄。 */
  readonly className?: string;
  /** 动作发生后的收尾——在 sheet 里承载时用来关掉 sheet，否则它会盖住要画的图表。 */
  readonly onAction?: () => void;
}

export function DrawingToolbar({
  controller,
  className = "mx-gutter mt-2",
  onAction,
}: DrawingToolbarProps) {
  const colors = useThemeColors();
  const { t } = useLingui();
  const drawingState = useChartDrawingState(controller);
  const isDeleteDisabled = !drawingState.isReady || drawingState.drawingCount === 0;

  // 收尾统一放在动作提交之后（同另两颗按钮）：取消时 sheet 应留在原地。
  const confirmClear = (): void => {
    Alert.alert(t`Clear drawings?`, t`This removes all drawings for the current market.`, [
      { text: t`Cancel`, style: "cancel" },
      {
        text: t`Clear`,
        style: "destructive",
        onPress: () => {
          controller.clearAll();
          onAction?.();
        },
      },
    ]);
  };

  return (
    <View
      testID={`drawing-count-${drawingState.drawingCount}`}
      accessibilityRole="toolbar"
      accessibilityLabel={t`Drawing tools`}
      className={`${className} flex-row gap-2`}
    >
      <Pressable
        testID={
          drawingState.isTrendLineConfirmed
            ? "drawing-trend-line-active"
            : drawingState.isTrendLineActive
              ? "drawing-trend-line-pending"
              : "drawing-trend-line"
        }
        accessibilityRole="button"
        accessibilityLabel={t`Trend Line`}
        accessibilityHint={t`Drag to position, then tap to place each point`}
        accessibilityState={{
          disabled: !drawingState.isReady,
          selected: drawingState.isTrendLineActive,
        }}
        disabled={!drawingState.isReady}
        onPress={() => {
          controller.selectTrendLine();
          onAction?.();
        }}
        className={
          drawingState.isTrendLineActive
            ? "flex-1 flex-row items-center justify-center gap-1.5 bg-primary/15 px-2"
            : "flex-1 flex-row items-center justify-center gap-1.5 bg-fill-2 px-2"
        }
        style={TOOLBAR_BTN_SHAPE}
      >
        <Icon
          accessible={false}
          name="trending-up-outline"
          size={17}
          color={drawingState.isReady ? colors.primary : colors.text3}
        />
        <Text
          numberOfLines={1}
          className={
            drawingState.isReady
              ? "text-caption font-semibold text-foreground"
              : "text-caption text-text-3"
          }
        >
          {t`Trend Line`}
        </Text>
      </Pressable>
      <Pressable
        testID="drawing-delete-selected"
        accessibilityRole="button"
        accessibilityLabel={t`Delete selected`}
        accessibilityHint={t`Select a drawing on the chart, then delete it`}
        accessibilityState={{ disabled: isDeleteDisabled }}
        disabled={isDeleteDisabled}
        onPress={() => {
          controller.deleteSelected();
          onAction?.();
        }}
        className="flex-1 flex-row items-center justify-center gap-1.5 bg-fill-2 px-2"
        style={TOOLBAR_BTN_SHAPE}
      >
        <Icon accessible={false} name="trash-outline" size={16} color={colors.mutedForeground} />
        <Text
          numberOfLines={1}
          className={
            isDeleteDisabled
              ? "text-caption text-text-3"
              : "text-caption font-semibold text-foreground"
          }
        >
          {t`Delete selected`}
        </Text>
      </Pressable>
      <Pressable
        testID="drawing-clear"
        accessibilityRole="button"
        accessibilityLabel={t`Clear drawings`}
        accessibilityState={{ disabled: !drawingState.isReady }}
        disabled={!drawingState.isReady}
        onPress={confirmClear}
        className="min-w-16 items-center justify-center bg-fill-2 px-2"
        style={TOOLBAR_BTN_SHAPE}
      >
        <Text
          className={
            drawingState.isReady
              ? "text-caption font-semibold text-short"
              : "text-caption text-text-3"
          }
        >
          {t`Clear`}
        </Text>
      </Pressable>
    </View>
  );
}
