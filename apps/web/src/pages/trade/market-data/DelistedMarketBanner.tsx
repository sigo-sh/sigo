import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { useActiveMarket } from "@sigla/perps";
import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";

/**
 * 主 DEX 下架永续市场的交易页横幅（SIGLA-863）：URL 直达下架币时停在原页，文案对齐官方。
 * 下架判据只读 `PerpMarket.isTradable`；market 未解析时不渲染（过渡态不报下架）。
 */
export function DelistedMarketBanner(): JSX.Element | null {
  const market = useActiveMarket();
  if (market === undefined || market.isTradable) return null;

  return (
    <Alert variant="destructive-banner" data-testid="delisted-market-banner">
      <AlertDescription>
        <Trans>This asset has been delisted.</Trans>
      </AlertDescription>
    </Alert>
  );
}
