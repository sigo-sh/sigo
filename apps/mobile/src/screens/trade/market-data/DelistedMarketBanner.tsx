// 主 DEX 下架永续市场提示条（SIGLA-863）—— 深链 / 历史跳转直达下架币时停在原屏，文案对齐官方。
//
// 位置：MarketHeader 下方、不随 FormScrollView 滚动。是否渲染由
// PerpsTradeSurface 按 `PerpMarket.isTradable` 决定，本组件只管呈现。
import { useLingui } from "@lingui/react/macro";

import { Callout } from "../../../ui";

export function DelistedMarketBanner() {
  const { t } = useLingui();

  return (
    <Callout
      testID="perps-delisted-market-banner"
      tone="short"
      icon
      alert
      className="mx-gutter mb-2"
    >
      {t`This asset has been delisted.`}
    </Callout>
  );
}
