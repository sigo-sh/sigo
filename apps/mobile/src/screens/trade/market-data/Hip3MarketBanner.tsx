import { Linking, Text } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import { useMasterAddress } from "@sigla/account";
import { useHip3BannerDismissal, type PerpMarket } from "@sigla/perps";
import { deployerDocsUrlOf } from "@sigla/perps/shell";
import { usePerpCollateralSymbol } from "@sigla/portfolio";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { kvStore } from "../../../platform/storage/kvStore";
import { Callout } from "../../../ui";

export function Hip3MarketBanner({ market }: { readonly market: PerpMarket }) {
  const { t } = useLingui();
  const quoteSymbol = usePerpCollateralSymbol(market, useScreenDemand());
  const viewer = useMasterAddress();
  const { isDismissed, isReady, dismiss } = useHip3BannerDismissal(
    market.isMainDex ? undefined : market.coin,
    viewer,
    kvStore,
  );
  const deployerDocsUrl = deployerDocsUrlOf(market.perpDex);
  if (market.isMainDex || !isReady || isDismissed || market.perpDex === null) return null;
  const symbol = market.headerName(quoteSymbol);
  const dex = market.perpDex;
  return (
    <Callout
      testID="hip3-market-banner"
      tone="info"
      onDismiss={dismiss}
      dismissLabel={t`Dismiss`}
      className="mx-gutter mb-2"
    >
      <Trans>
        {symbol} is a perp market deployed independently by {dex}. See {dex}&apos;s{" "}
        <Text
          accessibilityRole="link"
          className="underline"
          onPress={() => {
            if (deployerDocsUrl !== undefined) void Linking.openURL(deployerDocsUrl);
          }}
        >
          Docs
        </Text>{" "}
        for more details. Beware of low liquidity, high volatility, and increased liquidation risk.
      </Trans>
    </Callout>
  );
}
