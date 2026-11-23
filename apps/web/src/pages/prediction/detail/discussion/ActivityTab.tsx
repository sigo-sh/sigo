import type { ReactElement } from "react";

import { useEventTrades, type UseEventTradesInput } from "@sigla/prediction";

import { useNowMs } from "../../useNowMs";
import { ActivityPanel, ActivityPanelLoading, type ActivityMarketOption } from "./ActivityPanel";

export interface ActivityScope extends UseEventTradesInput {
  readonly markets: readonly ActivityMarketOption[];
}

/** Activity tab 的取数接线；渲染判据全部在纯件 `ActivityPanel`。 */
export function ActivityTab({ scope }: { readonly scope: ActivityScope | null }): ReactElement {
  if (scope === null) return <ActivityPanelLoading />;
  return <ConnectedActivityTab scope={scope} />;
}

function ConnectedActivityTab({ scope }: { readonly scope: ActivityScope }): ReactElement {
  const { eventId, eventSlug, allowedConditionIds, allowedAssetIds, markets } = scope;
  const activity = useEventTrades({ eventId, eventSlug, allowedConditionIds, allowedAssetIds });
  // 相对时间最细到分钟，避免唯一 ticker 每秒让十行做无意义重渲染。
  const nowMinuteMs = Math.floor(useNowMs() / 60_000) * 60_000;
  return <ActivityPanel key={eventId} activity={activity} markets={markets} nowMs={nowMinuteMs} />;
}
