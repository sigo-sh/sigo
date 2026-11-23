// 通用 facet 浏览面（tech / culture / politics / finance / economics / geopolitics / iran /
// sports / esports，ADR-0077 D2）—— 九个面共用同一条读 hook，按 registry key 参数化。
//
// ⚠️ 本组件**只在选中该分类时挂载**：`useSurfaceEvents` 没有 `enabled` 旋钮，无条件调用会让
// 十二个分类的请求在每次进面时一起打出去。挂载即取数、切走即卸载退订是这条脊柱的既定用法（同 web 的懒加载分流）。
import { useSurfaceEvents, type SurfaceKey } from "@sigla/prediction";
import { projectPredictionCards } from "@sigla/prediction/shell";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { PredictionCardList } from "./PredictionCardList";

export function RegistrySurface({
  surfaceKey,
  locale,
}: {
  surfaceKey: SurfaceKey;
  locale: string;
}) {
  const { data, isLoading, isError, refetch } = useSurfaceEvents(surfaceKey, {
    demand: useScreenDemand(),
  });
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
