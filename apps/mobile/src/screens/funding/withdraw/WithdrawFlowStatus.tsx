// Withdrawal Flow 提交后的阶段页（ADR-0156 / ADR-0159，与 web `WithdrawFlowStatus` 同一套阶段与文案口径；
// 版式与本壳 Deposit Flow 阶段页同形）。所有 route（CCTP / Legacy / HyperEVM）共用。
//
// - 签名中不在这里：与 mobile 充值同口径由表单 CTA 承载（拒签后金额仍在表单里），宿主只在签名之后切到本页。
// - 确认中（提交结果未知）：由 HL 账本核实，不给重试；核实确认没发出时宿主回到表单说「Nothing was sent」。
// - 无法确认提交：给 HL 账户历史链接，只有 Close——不给「放弃核实、回到表单」的出口（钱可能已出账）。
//   检测只随本屏挂载（与充值屏同口径），文案不承诺「离开后仍在后台核实」。
// - 无法确认到账（HyperEVM 到账复查翻转，ADR-0159 决策 9）：不宣称已到账，Done 结束 Flow（不永久占名额）。
// - 处理中 / 较慢：常规时长按 domain 档位选文案；较慢写明资金安全，有浏览器时给目的地址链接。Close 只离开，
//   Flow 在后台照常检测。等到账超过路线的结束阈值（判据失配 / 读源长期失败，SIGLA-944）再给「Stop tracking」：
//   钱可能仍会到账，附 HL 历史链接让用户先核对；结束后宿主回到表单，不再占着提现名额。
// - 已到账：回执（金额 / 带币种手续费 / 实到 / 目的地址 / HL 交易 / 目标链交易（浏览器打得开才列））。
//
// 阶段、金额、手续费、链接全部由 `@sigla/funds` 的 `useWithdrawalFlow` 派生，本组件只做格式化。
import { Linking, Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { WithdrawalFlowTargetNetwork, WithdrawalFlowView } from "@sigla/funds";
import { asAddress, safeBN, withThousands } from "@sigla/shared-kernel";

import { platformRuntime } from "../../../boot/platformRuntime";
import { Button, Row, Spinner } from "../../../ui";
import { WithdrawDestinationAddress } from "./WithdrawDestinationAddress";

function formatWithdrawAmount(amount: string, asset: string): string {
  return `${withThousands(safeBN(amount).toFixed())} ${asset}`;
}

/** 目标网络的用户侧链名（与 Deposit Flow 的来源链名同口径）。 */
function withdrawTargetChainLabel(targetNetwork: WithdrawalFlowTargetNetwork): string {
  if (targetNetwork === "hyperevm") return "HyperEVM";
  return platformRuntime.network.getCurrentNetwork() === "mainnet"
    ? "Arbitrum"
    : "Arbitrum Sepolia";
}

function shortHash(hash: string): string {
  return `${hash.slice(0, 6)}…${hash.slice(-4)}`;
}

function ExternalLink({
  url,
  label,
  testID,
}: {
  readonly url: string;
  readonly label: string;
  readonly testID: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="link"
      onPress={() => void Linking.openURL(url)}
      hitSlop={6}
    >
      <Text className="font-normal text-label text-foreground">{label}</Text>
    </Pressable>
  );
}

function Stage({
  testID,
  children,
}: {
  readonly testID: string;
  readonly children: React.ReactNode;
}) {
  return (
    <View testID={testID} className="items-center justify-center gap-2 px-6 py-16">
      {children}
    </View>
  );
}

interface Props {
  readonly flow: WithdrawalFlowView;
  /** 离开本屏，Flow 照常在后台检测。 */
  readonly onClose: () => void;
  /** 结论已定（已到账 / 到账复查翻转）后结束 Flow 并离开。 */
  readonly onDone: () => void;
  /** 已到账后结束 Flow，留在本屏回到空表单。 */
  readonly onWithdrawMore: () => void;
  /** 等到账超过结束阈值后用户放弃跟踪：结束 Flow，留在本屏回到空表单。 */
  readonly onEndTracking: () => void;
}

export function WithdrawFlowStatus({
  flow,
  onClose,
  onDone,
  onWithdrawMore,
  onEndTracking,
}: Props) {
  const { t, i18n } = useLingui();
  const targetChainLabel = withdrawTargetChainLabel(flow.targetNetwork);
  const amount = formatWithdrawAmount(flow.amount, flow.asset);

  const closeButton = (testID: string) => (
    <View className="mt-2 w-full">
      <Button testID={testID} variant="secondary" size="large" full onPress={onClose}>
        {t({ message: "Close", context: "dialog-action" })}
      </Button>
    </View>
  );

  switch (flow.phase) {
    // 宿主不在签名期渲染本组件；防御性给中性等待态，不铺第二张表单、不说未发生的事。
    case "signing":
      return (
        <Stage testID="withdraw-flow-signing">
          <Spinner />
        </Stage>
      );
    case "confirming":
      return (
        <Stage testID="withdraw-flow-confirming">
          <Spinner />
          <Text className="text-body font-semibold text-foreground">{t`Confirming your withdrawal…`}</Text>
          <Text className="font-normal text-center text-label text-muted-foreground">
            {i18n._(
              msg({
                message: `The connection dropped while submitting. We're checking Hyperliquid to see whether ${ph({ amount })} was sent.`,
              }),
            )}
          </Text>
          <Text className="font-normal text-center text-label text-muted-foreground">
            {flow.confirmingEta === "underAMinute"
              ? t`This usually takes under a minute. Please don't withdraw again yet.`
              : t`This can take up to 15 minutes on this route. Please don't withdraw again yet.`}
          </Text>
          {closeButton("withdraw-flow-confirming-close")}
        </Stage>
      );
    case "unverified":
      if (flow.unverifiedReason === "arrival") {
        return (
          <Stage testID="withdraw-flow-unverified-arrival">
            <Text className="text-body font-semibold text-foreground">
              {t`We couldn't confirm your withdrawal arrived`}
            </Text>
            <Text className="font-normal text-center text-label text-muted-foreground">
              {i18n._(
                msg({
                  message: `${ph({ amount })} was sent from Hyperliquid, but Circle's USDC contracts on ${ph({ targetChainLabel })} were paused or restricted at the time, so it may not have arrived. Check your ${ph({ targetChainLabel })} balance before withdrawing again.`,
                }),
              )}
            </Text>
            <ExternalLink
              testID="withdraw-flow-unverified-arrival-hl-link"
              url={flow.hlTxUrl ?? flow.hlHistoryUrl}
              label={
                flow.hlTxUrl !== null
                  ? t`View Hyperliquid transaction ↗`
                  : t`View Hyperliquid history ↗`
              }
            />
            <View className="mt-2 w-full">
              <Button
                testID="withdraw-flow-unverified-arrival-done"
                variant="secondary"
                size="large"
                full
                onPress={onDone}
              >
                {t`Done`}
              </Button>
            </View>
          </Stage>
        );
      }
      return (
        <Stage testID="withdraw-flow-unverified">
          <Text className="text-body font-semibold text-foreground">
            {t`We couldn't confirm your withdrawal`}
          </Text>
          <Text className="font-normal text-center text-label text-muted-foreground">
            {i18n._(
              msg({
                message: `We couldn't reach Hyperliquid to check whether ${ph({ amount })} was sent. Check your Hyperliquid history before withdrawing again.`,
              }),
            )}
          </Text>
          <ExternalLink
            testID="withdraw-flow-hl-history-link"
            url={flow.hlHistoryUrl}
            label={t`View Hyperliquid history ↗`}
          />
          {closeButton("withdraw-flow-unverified-close")}
        </Stage>
      );
    case "processing":
    case "slow": {
      const slow = flow.phase === "slow";
      const detail = slow
        ? flow.arrivalEta === "seconds"
          ? t`Your funds are safe and will arrive.`
          : t`The bridge is busy. Your funds are safe and will arrive.`
        : flow.arrivalEta === "seconds"
          ? t`Usually a few seconds`
          : flow.arrivalEta === "aboutAMinute"
            ? t`Usually within a minute`
            : t`Usually about 5 minutes`;
      return (
        <Stage testID={slow ? "withdraw-flow-slow" : "withdraw-flow-processing"}>
          {!slow && <Spinner />}
          <Text className="font-mono text-body font-semibold text-foreground">{amount}</Text>
          <Text className="font-normal text-label text-muted-foreground">
            {i18n._(msg({ message: `Hyperliquid → ${ph({ targetChainLabel })}` }))}
          </Text>
          <Text className={`text-body font-semibold ${slow ? "text-warning" : "text-foreground"}`}>
            {slow
              ? t`Taking longer than usual`
              : i18n._(msg({ message: `Moving to ${ph({ targetChainLabel })}` }))}
          </Text>
          <Text className="font-normal text-center text-label text-muted-foreground">{detail}</Text>
          {flow.hlTxHash !== null && flow.hlTxUrl !== null && (
            <ExternalLink
              testID="withdraw-flow-hl-tx-link"
              url={flow.hlTxUrl}
              label={`${shortHash(flow.hlTxHash)} ↗`}
            />
          )}
          {slow && flow.destinationExplorerUrl !== null && (
            <ExternalLink
              testID="withdraw-flow-explorer-link"
              url={flow.destinationExplorerUrl}
              label={`${t`Track it on the block explorer`} ↗`}
            />
          )}
          <Text className="font-normal text-center text-caption text-text-3">
            {t`You can leave this screen — the withdrawal keeps going in the background.`}
          </Text>
          {flow.canEndTracking && (
            <>
              <Text
                testID="withdraw-flow-end-tracking-hint"
                className="font-normal text-center text-label text-muted-foreground"
              >
                {t`Still not here? It may still arrive. Check your Hyperliquid history before withdrawing again.`}
              </Text>
              <ExternalLink
                testID="withdraw-flow-end-tracking-hl-history-link"
                url={flow.hlHistoryUrl}
                label={t`View Hyperliquid history ↗`}
              />
            </>
          )}
          {closeButton("withdraw-flow-close")}
          {flow.canEndTracking && (
            <View className="w-full">
              <Button
                testID="withdraw-flow-end-tracking"
                variant="ghost"
                size="large"
                full
                onPress={onEndTracking}
              >
                {t`Stop tracking`}
              </Button>
            </View>
          )}
        </Stage>
      );
    }
    case "arrived": {
      const arrived = formatWithdrawAmount(flow.arrivedAmount ?? flow.amount, flow.asset);
      return (
        <Stage testID="withdraw-flow-arrived">
          <Text className="text-body font-semibold text-foreground">{t`Withdrawal complete`}</Text>
          <Text className="font-normal text-center text-label text-muted-foreground">
            {i18n._(
              msg({
                message: `${ph({ arrived })} arrived in your wallet on ${ph({ targetChainLabel })}.`,
              }),
            )}
          </Text>
          <View className="w-full px-1">
            <Row size="sm" label={t`Amount`} testID="withdraw-flow-receipt-amount" value={amount} />
            <Row
              size="sm"
              label={t`Fee`}
              testID="withdraw-flow-receipt-fee"
              value={
                flow.fee === null ? "—" : formatWithdrawAmount(flow.fee.amount, flow.fee.asset)
              }
            />
            <Row
              size="sm"
              label={t`You received`}
              testID="withdraw-flow-receipt-received"
              value={arrived}
            />
            <Row
              size="sm"
              mono={false}
              label={t`Route`}
              value={i18n._(msg({ message: `Hyperliquid → ${ph({ targetChainLabel })}` }))}
            />
          </View>
          {/* 回执印完整目的地址（ADR-0160 决策 4），可框选核对、可复制。 */}
          <View className="w-full">
            <WithdrawDestinationAddress
              testID="withdraw-flow-receipt-destination"
              title={t`Destination`}
              address={asAddress(flow.destination)}
            />
          </View>
          {flow.hlTxHash !== null && flow.hlTxUrl !== null && (
            <ExternalLink
              testID="withdraw-flow-receipt-hl-tx-link"
              url={flow.hlTxUrl}
              label={`${t`Hyperliquid transaction`} ↗`}
            />
          )}
          {/* 目标链浏览器打不开时不列（HyperEVM 的 system tx hash 浏览器认不出，ADR-0159 决策 10）。 */}
          {flow.targetTxHash !== null && flow.targetTxUrl !== null && (
            <ExternalLink
              testID="withdraw-flow-receipt-target-tx-link"
              url={flow.targetTxUrl}
              label={`${i18n._(msg({ message: `${ph({ targetChainLabel })} transaction` }))} ↗`}
            />
          )}
          <View className="mt-2 w-full gap-2">
            <Button
              testID="withdraw-flow-done"
              variant="primary"
              size="large"
              full
              onPress={onDone}
            >
              {t`Done`}
            </Button>
            <Button
              testID="withdraw-flow-withdraw-more"
              variant="secondary"
              size="large"
              full
              onPress={onWithdrawMore}
            >
              {t`Withdraw more`}
            </Button>
          </View>
        </Stage>
      );
    }
  }
}
