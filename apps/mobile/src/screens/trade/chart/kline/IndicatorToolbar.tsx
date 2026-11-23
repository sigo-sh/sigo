// K 线指标图例（对照 mockup screen-chart.jsx 的 indicator legend）—— 稿这里是**无底纯文字**两段：
// 主图 overlay `MA EMA BOLL` │ 副图 `VOLUME MACD STOCH RSI`，激活档走 accentInk（= 我方 accent），
// 未激活走 text3。稿的第三格是 KDJ，vendored TV 没有该指标，按真名摆 STOCH（见 chartStudyCatalog）。
//
// 稿的副图四格是单选（切一个关一个）；我方保持各自独立开关——多副图是 TV 本就支持的能力，
// 收窄成单选是减功能。全量指标目录（SIGLA-478）搬进「图表设置」sheet，稿的图例行上没有那颗按钮。
import { Pressable, ScrollView, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { Divider } from "../../../../ui";
import { QUICK_STUDIES, SUB_STUDIES } from "./chartStudyCatalog";
import type { ChartStudyController } from "./chartStudyController";
import { StudyFeedbackMessage } from "./StudyFeedbackMessage";
import { useChartStudyState } from "./useChartStudyState";

interface IndicatorToolbarProps {
  readonly controller: ChartStudyController;
}

export function IndicatorToolbar({ controller }: IndicatorToolbarProps) {
  const { t } = useLingui();
  const studyState = useChartStudyState(controller);

  const renderStudy = (
    study: { readonly label: string; readonly name: string },
    forceOverlay: boolean,
  ) => {
    const checked = studyState.entities[study.name] !== undefined;
    const isPending = studyState.pending[study.name] !== undefined;
    const isAvailable = studyState.catalog.includes(study.name);
    return (
      <Pressable
        key={study.name}
        testID={`indicator-quick-${checked ? "added" : "available"}-${study.label}`}
        accessibilityRole="checkbox"
        accessibilityLabel={study.label}
        accessibilityHint={checked ? t`Remove indicator` : t`Add indicator`}
        accessibilityState={
          isPending ? { checked, disabled: true, busy: true } : { checked, disabled: !isAvailable }
        }
        disabled={!isAvailable || isPending}
        onPress={() => controller.toggleStudy(study.name, { forceOverlay })}
        hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
      >
        <Text
          className={
            checked
              ? "text-caption font-mono-bold text-primary"
              : "text-caption font-mono-bold text-text-3"
          }
        >
          {study.label}
        </Text>
      </Pressable>
    );
  };

  return (
    <View className="mx-gutter mt-2 gap-2">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="flex-row items-center gap-3.5"
      >
        {QUICK_STUDIES.map((study) => renderStudy(study, true))}
        <Divider orientation="vertical" className="h-3.5" />
        {SUB_STUDIES.map((study) => renderStudy(study, false))}
      </ScrollView>
      {studyState.feedback !== undefined ? (
        <StudyFeedbackMessage feedback={studyState.feedback} className="text-caption text-short" />
      ) : null}
    </View>
  );
}
