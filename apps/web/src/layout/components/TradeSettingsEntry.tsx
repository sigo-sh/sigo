import type { JSX } from "react";

import { TradeSettingsTrigger } from "@sigla/trade-settings/web";

import { SpotDustingField } from "./SpotDustingField";

/** 交易设置齿轮 + 壳注入的账户级设置段；下单栏页签头与抽屉形态顶栏共用同一装配。 */
export function TradeSettingsEntry({
  size,
}: {
  readonly size?: "default" | "compact" | undefined;
}): JSX.Element {
  return <TradeSettingsTrigger size={size} accountSettings={<SpotDustingField />} />;
}
