// weather bespoke 面（票 15 的全量形态）——一发拉整份并集工作集，facet 过滤本可在本地做
// （`projectWeatherSurface`），首版不渲子档侧栏故直接全量渲。
//
// 同 RegistrySurface：只在选中 weather 时挂载，hook 无 `enabled` 旋钮。
import { useWeatherSurface } from "@sigla/prediction";
import { projectPredictionCards } from "@sigla/prediction/shell";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { PredictionCardList } from "./PredictionCardList";

export function WeatherSurface({ locale }: { locale: string }) {
  const { data, isLoading, isError, refetch } = useWeatherSurface(useScreenDemand());
  const cards = projectPredictionCards(data?.events ?? []);
  return (
    <PredictionCardList
      cards={cards}
      isLoading={isLoading}
      isError={isError}
      onRetry={() => void refetch()}
      locale={locale}
    />
  );
}
