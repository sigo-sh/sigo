// 交易页 Strategy 面：展示账户下运行中的算法单——TWAP 在前、Chase 在后（照设计稿）；之后是名下活跃的实盘策略部署
//（SIGLA-2055，spec §11.9：币、方向、Live、策略名 · 版本，点进部署页）。
// 算法单都不是 resting open order：TWAP 母单生命周期由 twapStates 驱动，Chase 会话归客户端 runner，
// 故独立于挂单面。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import type { PortfolioTwapActiveRow } from "@sigla/portfolio";
import type { Address } from "@sigla/shared-kernel";
import type { ActiveLiveDeployment } from "@sigla/strategy";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Icon, Tag } from "../../ui";
import { ChaseCardRow } from "./positions/ChaseCard";
import { TwapCardRow } from "./positions/TwapCard";
import type { TwapTerminateActionFactory } from "./twapTerminateActions";
import type { ActiveChase } from "./useActiveChases";
import type { MobileCancelFeedback } from "./useMobileCancelFeedback";

export function StrategySection({
  address,
  twapRows,
  chases,
  liveDeployments = [],
  terminateActionFor,
  feedback,
}: {
  /** 永续 Chase 卡的杠杆 tag 按 (address, coin) 读该币当前杠杆设置。 */
  readonly address: Address | undefined;
  /** perp / spot 母单的品类判定与市场 join 已在 `@sigla/portfolio` 的 `projectTwapActivityRows` 做好
   * （SIGLA-1222：本组件不再自己按 coin 查 perp 市场表，那是本票要修的那个 bug 的来源）。 */
  readonly twapRows: ReadonlyArray<PortfolioTwapActiveRow>;
  readonly chases: ReadonlyArray<ActiveChase>;
  /** 名下活跃（运行中 + 暂停中）的实盘部署；交易屏之外的宿主不传。 */
  readonly liveDeployments?: ReadonlyArray<ActiveLiveDeployment>;
  readonly terminateActionFor: TwapTerminateActionFactory;
  readonly feedback: MobileCancelFeedback;
}) {
  const total = twapRows.length + chases.length + liveDeployments.length;
  const isEmpty = total === 0;
  // 有策略时按卡片内容自然撑高，交给外层 FormScrollView 滚动；`flex-1` 只用于空态居中。
  return (
    <View className={isEmpty ? "flex-1" : undefined} testID="trade-strategy-section">
      {isEmpty ? (
        <View className="flex-1 justify-center">
          <Text className="font-normal py-6 text-center text-body text-text-3">
            <Trans>No active strategies</Trans>
          </Text>
        </View>
      ) : (
        <>
          {twapRows.map((row, index) => (
            <TwapCardRow
              key={row.id}
              twap={row.twap}
              market={row.market}
              last={index === total - 1}
              terminateActionFor={terminateActionFor}
              feedback={feedback}
            />
          ))}
          {chases.map((chase, index) => (
            <ChaseCardRow
              key={chase.session.chaseId}
              address={address}
              chase={chase}
              last={twapRows.length + index === total - 1}
              feedback={feedback}
            />
          ))}
          {liveDeployments.map((deployment, index) => (
            <LiveDeploymentRow
              key={deployment.deploymentId}
              deployment={deployment}
              last={twapRows.length + chases.length + index === total - 1}
            />
          ))}
        </>
      )}
    </View>
  );
}

/** 一个实盘策略部署：币、持仓方向（空仓不画）、Live、策略名 · 版本；点进部署页。 */
function LiveDeploymentRow({
  deployment,
  last,
}: {
  readonly deployment: ActiveLiveDeployment;
  readonly last: boolean;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const colors = useThemeColors();
  const { coin, direction, scriptName, versionNumber } = deployment;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={i18n._(
        msg({ message: `${ph({ name: scriptName })}, live on ${ph({ coin })}` }),
      )}
      testID={`trade-live-deployment-${deployment.deploymentId}`}
      onPress={() =>
        router.push({ pathname: "/strategy-deployment", params: { id: deployment.deploymentId } })
      }
      className={`flex-row items-center gap-3 py-3.5 ${last ? "" : "border-b border-hair"}`}
    >
      <View className="flex-1">
        {/* 实盘只跑 HL 主 DEX 永续，显示名同 PerpMarket.displayName（{COIN}-USDC） */}
        <Text className="text-title font-bold text-foreground">{`${coin}-USDC`}</Text>
        <View className="mt-0.5 flex-row gap-1.5">
          {direction === null ? null : (
            <Tag tone={direction === "long" ? "up" : "down"}>
              {direction === "long" ? t`Long` : t`Short`}
            </Tag>
          )}
          <Tag tone="accent">{t`Live`}</Tag>
        </View>
        <Text className="mt-1 text-label text-muted-foreground">
          {i18n._(
            msg({ message: `${ph({ name: scriptName })} · v${ph({ number: versionNumber })}` }),
          )}
        </Text>
      </View>
      <Icon name="chevron-forward" size={16} color={colors.text3} />
    </Pressable>
  );
}
