// 通知跳转（`?protocol=1`）的 perp / spot 落地：先按当前网络 universe 校验，查得到才进 Trade，查不到给
// 「已下架」提示而不静默回落（通知指向的是一笔具体市场的事件）。outcome 通知由 MarketRedirectScreen
// 派给 OutcomeLocatorScreen。
import { Text } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useResolvedPerpLocator } from "@sigla/perps";
import { useResolvedSpotMarketLocator } from "@sigla/spot";

import type { TradeSurfaceTarget } from "../../../platform/market-picker/tradeTarget";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { Header, Screen } from "../../../ui";
import { OpenTradeSurface } from "./OpenTradeSurface";

function MarketNotice({ loading }: { loading: boolean }) {
  const { t } = useLingui();
  return (
    <Screen surface="plain">
      <Header title={t`Market`} />
      <Text className="p-5 text-muted-foreground">
        {loading ? t`Loading market…` : t`This market is no longer available on this network.`}
      </Text>
    </Screen>
  );
}
/** 通知只承载 perp / spot；outcome 定位串走 `OutcomeLocatorScreen`。 */
type NotificationTarget = Extract<TradeSurfaceTarget, { readonly kind: "perp" | "spot" }>;

/** 冷启动深链要等 HL 市场目录返回后才知道目标，校验通过再挂 `OpenTradeSurface` 同步外部路由。 */
function OpenNotificationTrade({
  target,
  loading,
}: {
  target: NotificationTarget | null;
  loading: boolean;
}) {
  if (target === null) return <MarketNotice loading={loading} />;
  return (
    <>
      <OpenTradeSurface target={target} />
      <MarketNotice loading />
    </>
  );
}
function NotificationSpot({ locator }: { locator: string }) {
  const { resolved, isLoading } = useResolvedSpotMarketLocator(locator, useScreenDemand());
  return (
    <OpenNotificationTrade
      target={resolved ? { kind: "spot", locator: resolved.locator } : null}
      loading={isLoading}
    />
  );
}
function NotificationPerp({ locator }: { locator: string }) {
  const { resolved, isLoading } = useResolvedPerpLocator(locator);
  return (
    <OpenNotificationTrade
      target={resolved ? { kind: "perp", locator: resolved.locator } : null}
      loading={isLoading}
    />
  );
}

/** 只消费协议定位串；价格、仓位、成交继续由各 context 向 HL 读取。 */
export function NotificationMarketScreen({ target }: { target: NotificationTarget }) {
  switch (target.kind) {
    case "perp":
      return <NotificationPerp locator={target.locator} />;
    case "spot":
      return <NotificationSpot locator={target.locator} />;
    default: {
      const exhaustive: never = target;
      return exhaustive;
    }
  }
}
