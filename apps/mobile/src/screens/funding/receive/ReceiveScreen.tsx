// 收款屏（`/receive`，ADR-0177 · SIGLA-1467 / 1483）：资金入口硬门 + 按账户来源列四条入金路径（1 → 4）。
//
// - 门归 `@sigla/account` 的 `receiveAccess`（纯函数，壳侧呈现见 ./ReceiveGate）：本地钱包未备份 ⇒ 弹回备份屏
//   （`/wallet/backup?next=receive`，备份完回到这里）；元数据未读回 ⇒ 等，不先放出地址。
// - 路径按来源谓词过滤：本机没有 master（扫码关联）⇒ 隐藏两条要本机签源链 tx 的桥入项并提示回桌面。
// - 每条附实时最小额 / 费用 / ETA：Arbitrum USDC 取 funds 的 route 报价（CCTP 费实时读）；Unit 取已发布 capability
//   （vendor 实时报价，未发布即不可用，fail closed）；HyperCore 内转账与 HyperEVM 的 1 USDC 新账户激活费见
//   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/activation-gas-fee 。
// - 执行复用 funds 既有 Deposit 屏（`/deposit?asset=`）；只需「打到这个地址」的路径在本屏 sheet 里出地址块
//   （QR + 地址 + 复制不可拆，`ReceiveAddressBlock`）。
import { Pressable, ScrollView, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useAccountContext, type ReceiveRoute } from "@sigla/account";
import {
  useCctpDepositFee,
  useFundingCapabilitySelection,
  type FundingCapability,
} from "@sigla/funds";
import { offersHyperEvmRoute, quoteFundingRoute } from "@sigla/funds/shell";
import { formatWireQuote, withThousands } from "@sigla/shared-kernel";

import { platformRuntime } from "../../../boot/platformRuntime";
import { useAuthGateBranch } from "../../../platform/auth/AuthGate";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Header, Icon, LoadingPanel, Screen, Sheet, useSheetWith } from "../../../ui";
import { LoginGate } from "../../settings/account/setup/LoginGate";
import { ReceiveGateFallback } from "../ReceiveGate";
import { useReceiveAccess } from "../useReceiveAccess";
import { ReceiveAddressSheet, type ReceiveAddressSheetProps } from "./ReceiveAddressSheet";

export function ReceiveScreen() {
  const { t } = useLingui();
  return (
    <Screen surface="grouped">
      <Header title={t`Receive`} />
      <ReceivePanel />
    </Screen>
  );
}

function ReceivePanel() {
  const { t } = useLingui();
  const branch = useAuthGateBranch();
  const access = useReceiveAccess();

  if (branch.kind === "guest") return <LoginGate message={t`Log in to make a deposit.`} />;
  if (branch.kind === "pending" || access === null) {
    return <LoadingPanel />;
  }
  if (access.kind !== "open") return <ReceiveGateFallback access={access} />;
  return <ReceiveRoutes address={branch.address} routes={access.routes} />;
}

function ReceiveRoutes({
  address,
  routes,
}: {
  readonly address: string;
  readonly routes: readonly ReceiveRoute[];
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const { masterWallet } = useAccountContext();
  // 「只需打到这个地址」两条路径共用一只自持地址 sheet（ADR-0233），主体 = 点击时的标题 / 地址 / 说明。
  const addressSheet = useSheetWith<ReceiveAddressSheetProps>();
  // 资产 / route 都是 funds capability 的投影：首项恒为 first-party USDC（default route），Unit 资产随 vendor 报价发布。
  const selection = useFundingCapabilitySelection("deposit", { account: address });
  const fee = useCctpDepositFee(selection.route);
  const quote = quoteFundingRoute(
    selection.isRouteResolving ? null : selection.route,
    "deposit",
    fee.data?.toFixed() ?? null,
  );
  const unitCapabilities = selection.assetOptions.flatMap((option) =>
    option.capabilities.filter((capability) => capability.kind === "unit-deposit"),
  );
  const isMainnet = platformRuntime.network.getCurrentNetwork() === "mainnet";
  const arbitrumLabel = isMainnet ? "Arbitrum" : "Arbitrum Sepolia";

  const metrics = (minimum: string | null, feeText: string | null, eta: string) =>
    [
      i18n._(
        msg({
          message: `Min ${ph({ minimum: minimum ?? "…" })}`,
          comment: "Receive screen route metric: minimum deposit amount with unit.",
        }),
      ),
      i18n._(
        msg({
          message: `Fee ${ph({ fee: feeText ?? "…" })}`,
          comment: "Receive screen route metric: fee with unit, or 'Free'.",
        }),
      ),
      eta,
    ].join(" · ");

  // 外部钱包有 funds 的 HyperEVM → Core 执行面（ADR-0158）；app 内签名器（社交 / 本地钱包）那条执行尚未接（后续票），
  // 这里如实写「只收不转」，不暗示本 App 能把它挪进 Hyperliquid。
  const hyperEvmExecutable = offersHyperEvmRoute("deposit", masterWallet);
  const hyperEvmReceiveOnly = t`Funds sent here stay on HyperEVM for now. Moving them into Hyperliquid from this app is coming soon.`;
  const activationNote = t`The first transfer into a new Hyperliquid account includes a one-time 1 USDC activation fee.`;

  return (
    <ScrollView className="flex-1" contentContainerClassName="gap-3 p-gutter">
      {/* react-doctor-disable-next-line react-doctor/rn-no-scrollview-mapped-list -- 入金路线是 ReceiveRoute 有限枚举（个位数张卡），不是数据列表，虚拟化无收益 */}
      {routes.map((route) => {
        switch (route) {
          case "arbitrumUsdc":
            return (
              <RouteCard
                key={route}
                testID="receive-route-arbitrum"
                icon="swap-horizontal-outline"
                title={i18n._(msg({ message: `USDC on ${ph({ chain: arbitrumLabel })}` }))}
                detail={t`Send from an exchange or another wallet. When it arrives, confirm once to move it into Hyperliquid.`}
                metrics={metrics(
                  quote === null ? null : `${withThousands(quote.minimum.toFixed())} USDC`,
                  quote === null
                    ? null
                    : quote.fee.isZero()
                      ? t`Free`
                      : `${formatWireQuote(quote.fee)} USDC`,
                  t`~1 min`,
                )}
                onPress={() => router.push({ pathname: "/deposit", params: { asset: "USDC" } })}
              />
            );
          case "unit":
            return (
              <UnitRouteCard
                key={route}
                capabilities={unitCapabilities}
                pending={selection.isRequestedAssetPending}
                formatMetrics={(capability) =>
                  metrics(
                    capability.minimum === null
                      ? null
                      : `${capability.minimum} ${capability.asset}`,
                    capability.fee === null
                      ? null
                      : `${capability.fee.amount} ${capability.fee.asset}`,
                    capability.eta ?? "—",
                  )
                }
                onSelect={(asset) => router.push({ pathname: "/deposit", params: { asset } })}
              />
            );
          case "otherAccount":
            return (
              <RouteCard
                key={route}
                testID="receive-route-other-account"
                icon="people-outline"
                title={t`From another account on this device`}
                detail={t`Switch to that account and send USDC to this account’s address. It arrives in seconds with no gas.`}
                metrics={metrics("—", t`Free`, t`A few seconds`)}
                onPress={() =>
                  void addressSheet.present({
                    title: t`From another account on this device`,
                    addressTitle: t`Your Hyperliquid address`,
                    address,
                    notes: [
                      t`Switch to the sending account, open Send, and paste this address.`,
                      activationNote,
                    ],
                  })
                }
              />
            );
          case "hyperEvmUsdc":
            return (
              <RouteCard
                key={route}
                testID="receive-route-hyperevm"
                icon="layers-outline"
                title={t`USDC on HyperEVM`}
                detail={
                  hyperEvmExecutable
                    ? t`Send USDC on HyperEVM to this address. Moving it into Hyperliquid costs a little HYPE for gas.`
                    : hyperEvmReceiveOnly
                }
                metrics={metrics("—", t`HYPE gas`, t`A few seconds`)}
                onPress={() =>
                  hyperEvmExecutable
                    ? router.push({ pathname: "/deposit", params: { asset: "USDC" } })
                    : void addressSheet.present({
                        title: t`USDC on HyperEVM`,
                        addressTitle: t`Your HyperEVM address`,
                        address,
                        notes: [
                          t`Only send USDC on the HyperEVM network to this address.`,
                          hyperEvmReceiveOnly,
                        ],
                      })
                }
              />
            );
        }
      })}
      <Sheet controller={addressSheet.controller} testID="receive-address-native-sheet">
        {addressSheet.subject !== null && <ReceiveAddressSheet {...addressSheet.subject} />}
      </Sheet>
    </ScrollView>
  );
}

type RouteIcon = "swap-horizontal-outline" | "people-outline" | "layers-outline" | "logo-bitcoin";

function RouteCard({
  testID,
  icon,
  title,
  detail,
  metrics,
  onPress,
}: {
  readonly testID: string;
  readonly icon: RouteIcon;
  readonly title: string;
  readonly detail: string;
  readonly metrics: string;
  readonly onPress: () => void;
}) {
  const colors = useThemeColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      className="flex-row items-start gap-3 rounded-card bg-card px-4 py-3.5"
    >
      <Icon name={icon} size={20} color={colors.foreground} />
      <View className="min-w-0 flex-1 gap-1">
        <Text className="text-title font-bold text-foreground">{title}</Text>
        <Text className="font-normal text-label leading-4 text-muted-foreground">{detail}</Text>
        <Text className="font-mono text-caption text-text-3">{metrics}</Text>
      </View>
      <Icon name="chevron-forward" size={18} color={colors.text3} />
    </Pressable>
  );
}

/** Unit 路径：零 gas 直入 spot。每个已发布资产一行（最小额 / 费用 / ETA 随 vendor 实时报价）。 */
function UnitRouteCard({
  capabilities,
  pending,
  formatMetrics,
  onSelect,
}: {
  readonly capabilities: readonly FundingCapability[];
  readonly pending: boolean;
  readonly formatMetrics: (capability: FundingCapability) => string;
  readonly onSelect: (asset: string) => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  return (
    <View testID="receive-route-unit" className="gap-2 rounded-card bg-card px-4 py-3.5">
      <View className="flex-row items-start gap-3">
        <Icon name="logo-bitcoin" size={20} color={colors.foreground} />
        <View className="min-w-0 flex-1 gap-1">
          <Text className="text-title font-bold text-foreground">{t`BTC, ETH, SOL and more`}</Text>
          <Text className="font-normal text-label leading-4 text-muted-foreground">
            {t`No gas needed: send from any wallet or exchange and it lands straight in your Hyperliquid spot balance (via Unit).`}
          </Text>
        </View>
      </View>
      {capabilities.length === 0 ? (
        <Text
          testID="receive-route-unit-unavailable"
          className="font-normal text-label text-text-3"
        >
          {pending ? t`Loading…` : t`Not available right now.`}
        </Text>
      ) : (
        capabilities.map((capability) => (
          <Pressable
            key={capability.id}
            testID={`receive-route-unit-${capability.asset}`}
            accessibilityRole="button"
            onPress={() => onSelect(capability.asset)}
            // radius-exempt: Unit 资产子行 36 高 / 圆角 8，稿 `mobile-receive`
            className="h-[36px] flex-row items-center gap-2 rounded-[8px] bg-fill-2 px-3"
          >
            <Text numberOfLines={1} className="min-w-20 text-body font-bold text-foreground">
              {capability.asset}
            </Text>
            <Text numberOfLines={1} className="flex-1 font-mono text-caption text-text-3">
              {formatMetrics(capability)}
            </Text>
            <Icon name="chevron-forward" size={16} color={colors.text3} />
          </Pressable>
        ))
      )}
    </View>
  );
}
