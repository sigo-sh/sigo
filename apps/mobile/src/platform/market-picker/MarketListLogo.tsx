// mobile 市场列表的行图标：perp 按 coin 取 logo，spot 按 tokenId，outcome 用通用图标。
// 市场列表行与首页行情预览共用（尺寸不同）。
import { View } from "react-native";

import type { MarketLogo } from "@sigla/market-selector";

import { Coin, Icon } from "../../ui";
import {
  currentPerpAssetLogoIdentity,
  currentSpotAssetLogoIdentity,
} from "../asset-branding/identity";
import { useThemeColors } from "../theme/useThemeColors";

export function MarketListLogo({
  logo,
  size = 32,
}: {
  readonly logo: MarketLogo;
  readonly size?: number;
}) {
  const colors = useThemeColors();
  if (logo.kind === "perp") {
    return <Coin sym={logo.coin} size={size} identity={currentPerpAssetLogoIdentity(logo.coin)} />;
  }
  if (logo.kind === "spot") {
    return (
      <Coin sym={logo.symbol} size={size} identity={currentSpotAssetLogoIdentity(logo.tokenId)} />
    );
  }
  return (
    <View
      style={{ width: size, height: size }}
      className="bg-fill-2 items-center justify-center rounded-full"
    >
      <Icon
        accessible={false}
        name="stats-chart-outline"
        size={15}
        color={colors.mutedForeground}
      />
    </View>
  );
}
