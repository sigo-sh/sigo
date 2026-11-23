// crypto bespoke 面（ADR-0084 D4）——与 registry 面**不同的端点**（cadence/coin/board 三维 facet），
// 故单开一支。首版不渲 facet 侧栏（稿的 mobile 档也没有），拉全量。
//
// 同 RegistrySurface：只在选中 crypto 时挂载，hook 无 `enabled` 旋钮。
import { useCryptoSurfaceEvents } from "@sigla/prediction";
import { projectPredictionCards } from "@sigla/prediction/shell";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { PredictionCardList } from "./PredictionCardList";

export function CryptoSurface({ locale }: { locale: string }) {
  const { data, isLoading, isError, refetch } = useCryptoSurfaceEvents({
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
