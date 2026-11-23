import type { MarketSelectorStorage } from "@sigla/market-selector";
import type { TradeSettingsStorage } from "@sigla/trade-settings";

import { kvStore } from "../storage/kvStore";

/** Mobile 壳的交易偏好 storage adapter；跨启动持久化统一落 `expo-sqlite/kv-store`。 */
export const mobileTradeSettingsStorage: TradeSettingsStorage & MarketSelectorStorage = kvStore;
