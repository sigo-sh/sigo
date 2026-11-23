// 分类横向导航（照稿 pred-list.jsx 的 category rail：下划线选中态、可横滑）。
//
// 文案与图标是**壳的展示策展**（Lingui 归壳），故 label 字典在本文件；清单与顺序在
// `predictionCategories.ts`。两者分开的理由同 web：清单要能被非 UI 代码消费，文案不能。
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { PREDICTION_CATEGORIES, type PredictionCategory } from "@sigla/prediction/shell";

import { LineTabs } from "../../../ui";

interface PredictionCategoryRailProps {
  active: PredictionCategory;
  onChange: (category: PredictionCategory) => void;
}

export function PredictionCategoryRail({ active, onChange }: PredictionCategoryRailProps) {
  const { t } = useLingui();
  // 逐条穷尽打型：新增分类忘了配文案 ⇒ 编译期红，不会静默印出 key。
  const labels: Record<PredictionCategory, string> = {
    trending: t`Trending`,
    politics: t`Politics`,
    crypto: t`Crypto`,
    economics: t`Economics`,
    finance: t`Finance`,
    tech: t`Tech`,
    sports: t`Sports`,
    esports: t`Esports`,
    culture: t`Culture`,
    iran: t`Iran`,
    geopolitics: t`Geopolitics`,
    weather: t`Weather`,
  };

  return (
    <View className="mt-3">
      <LineTabs
        scrollable
        options={PREDICTION_CATEGORIES.map((value) => ({ value, label: labels[value] }))}
        value={active}
        onChange={onChange}
        testID="prediction-category"
      />
    </View>
  );
}
