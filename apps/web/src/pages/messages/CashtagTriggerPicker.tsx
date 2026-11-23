// `$` 币种候选（SIG-249 统一 TriggerPicker；SIG-251 起与统一搜索同源：perps multiverse + spot markets）。
// 候选只说「有哪个币」：插进正文的是 coin 原文（perp `BTC` / spot `PURR/USDC`），点开由交易页按 coin 语法分流。
// 单独成件：只有真的在打 `$` 时才挂，避免私信页正常渲染也依赖 perps / spot runtime。
import { useLingui } from "@lingui/react/macro";

import type { ComposerTrigger } from "@sigla/chat-kernel";
import { useAllPerpMarkets } from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useSpotMarkets } from "@sigla/spot";
import { spotMarketLocator } from "@sigla/spot/shell";
import { TriggerPicker, type TriggerPickerOption } from "@sigla/widgets/chat";

const CANDIDATE_LIMIT = 8;

export function CashtagTriggerPicker({
  trigger,
  onPick,
}: {
  readonly trigger: ComposerTrigger;
  readonly onPick: (option: TriggerPickerOption) => void;
}) {
  const { t } = useLingui();
  const { markets } = useAllPerpMarkets();
  const { markets: spotMarkets } = useSpotMarkets(ACTIVE_MARKET_DATA_DEMAND);
  const query = trigger.query.toLowerCase();
  // HIP-3 的 `xyz:NVDA` 含 `:`，不是合法币种标签；现货定位串 `@NNN` 也不适合作标签，只收显示名 pair。
  const symbols: string[] = [];
  for (const market of markets) if (!market.coin.includes(":")) symbols.push(market.coin);
  for (const market of spotMarkets) {
    const locator = spotMarketLocator(market, spotMarkets);
    if (locator.includes("/")) symbols.push(locator);
  }
  const seen = new Set<string>();
  const options: TriggerPickerOption[] = [];
  for (const symbol of symbols) {
    if (options.length >= CANDIDATE_LIMIT) break;
    if (!symbol.toLowerCase().startsWith(query) || seen.has(symbol)) continue;
    seen.add(symbol);
    options.push({ id: symbol, label: `$${symbol}` });
  }
  return (
    <TriggerPicker
      testID="dm-cashtag-picker"
      title={t`Coins`}
      options={options}
      emptyText={t`No coin matches.`}
      onPick={onPick}
    />
  );
}
