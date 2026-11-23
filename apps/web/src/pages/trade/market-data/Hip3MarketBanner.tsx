import { Trans, useLingui } from "@lingui/react/macro";

import { useMasterAddress } from "@sigla/account";
import {
  useActiveMarket,
  useHip3BannerDismissal,
  type Hip3BannerPreferenceStorage,
} from "@sigla/perps";
import { deployerDocsUrlOf } from "@sigla/perps/shell";
import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";

import { usePerpsOrderBookQuote } from "../usePerpsOrderBookQuote";

const storage: Hip3BannerPreferenceStorage = {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
};

export function Hip3MarketBanner() {
  const { t } = useLingui();
  const market = useActiveMarket();
  const { quoteCoin } = usePerpsOrderBookQuote(market);
  const viewer = useMasterAddress();
  const coin = market && !market.isMainDex ? market.coin : undefined;
  const { isDismissed, isReady, dismiss } = useHip3BannerDismissal(coin, viewer, storage);
  const deployerDocsUrl = deployerDocsUrlOf(market?.perpDex);
  if (
    market === undefined ||
    market.isMainDex ||
    !isReady ||
    isDismissed ||
    market.perpDex === null
  )
    return null;
  const symbol = market.headerName(quoteCoin);
  const dex = market.perpDex;
  return (
    <Alert
      data-testid="hip3-market-banner"
      variant="banner"
      onDismiss={dismiss}
      dismissLabel={t`Dismiss`}
    >
      <AlertDescription>
        <p>
          <Trans>
            {symbol} is a perp market deployed independently by {dex}. See {dex}&apos;s{" "}
            <a href={deployerDocsUrl} target="_blank" rel="noreferrer" className="underline">
              Docs
            </a>{" "}
            for more details. Beware of low liquidity, high volatility, and increased liquidation
            risk.
          </Trans>
        </p>
      </AlertDescription>
    </Alert>
  );
}
