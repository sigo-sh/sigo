// 账户内划转 Flow 提交后的阶段页（ADR-0238；与 web `CoreEvmTransferFlowStatus` 同一套阶段与文案口径）。
//
// - 签名中不在这里：由表单 CTA（「Transferring…」）承载。
// - 处理中 / 较慢：金额 + 路线 + 三步（已发出 → 正在到账 → 可用）。Flow 活过 sheet：根布局常驻的检测照常判到账，
//   重开 sheet 即见进度。过了结束阈值才给「Stop tracking」，附 HL 历史链接先核对。
// - 已到账：回执（金额 / 路线 / 到账交易）。Spot→EVM 的到账交易是 system tx，浏览器打不开（ADR-0159 决策 10），
//   只给可复制的 hash；EVM→Spot 给 HL 账本交易链接。
// - 失败（EVM→Spot 的 HyperEVM 交易 revert）：确定失败，钱留在 HyperEVM（只花了 gas）。
// - 未核实（Spot→EVM 匹配到 system tx，但代币合约现在会拒绝这笔 `transfer`）：不宣称成功，让用户核对余额。
//
// 阶段、链接全部由 `@sigla/funds` 派生，本组件只做格式化。
import { Linking, Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { CoreEvmTransferFlowView } from "@sigla/funds";
import { shortenHash, withThousands } from "@sigla/shared-kernel";

import { Button, IconHero, Row, Spinner } from "../../../../ui";
import { coreEvmTransferRouteText } from "./coreEvmTransferRouteText";
import { CoreEvmTransferTxHash } from "./CoreEvmTransferTxHash";

interface CoreEvmTransferFlowStatusProps {
  readonly flow: CoreEvmTransferFlowView;
  /** 离开 sheet，Flow 照常在后台检测。 */
  readonly onClose: () => void;
  /** 看完结论后结束 Flow 并离开。 */
  readonly onDone: () => void;
  /** 已到账后结束 Flow，留在 sheet 回到空表单。 */
  readonly onTransferMore: () => void;
  readonly onEndTracking: () => void;
}

function TxRow({ hash, url, label }: { hash: string; url: string | null; label: string }) {
  return (
    <Row
      size="sm"
      divider
      label={label}
      trailing={
        url === null ? (
          <CoreEvmTransferTxHash txHash={hash} />
        ) : (
          <Pressable
            testID="core-evm-transfer-flow-tx-link"
            accessibilityRole="link"
            hitSlop={6}
            onPress={() => void Linking.openURL(url)}
          >
            <Text className="font-mono text-body font-semibold text-foreground">
              {`${shortenHash(hash)} ↗`}
            </Text>
          </Pressable>
        )
      }
    />
  );
}

export function CoreEvmTransferFlowStatus({
  flow,
  onClose,
  onDone,
  onTransferMore,
  onEndTracking,
}: CoreEvmTransferFlowStatusProps) {
  const { t, i18n } = useLingui();
  const transferred = `${withThousands(flow.amount)} ${flow.asset.displayName}`;
  const toEvm = flow.direction === "coreToEvm";
  const doneButton = (
    <Button testID="core-evm-transfer-done" variant="primary" size="large" full onPress={onDone}>
      {t`Done`}
    </Button>
  );

  switch (flow.phase) {
    case "arrived":
      return (
        <View testID="core-evm-transfer-succeeded" className="items-center gap-3.5 pb-2">
          <IconHero icon="checkmark" tone="long" title={t`Transfer succeeded`}>
            {toEvm
              ? i18n._(msg({ message: `${ph({ transferred })} arrived in your HyperEVM wallet.` }))
              : i18n._(
                  msg({
                    message: `${ph({ transferred })} arrived in your HyperCore Spot balance.`,
                  }),
                )}
          </IconHero>
          <View className="w-full rounded-card bg-fill-2 px-3.5 py-1">
            <Row
              size="sm"
              label={t`Amount`}
              value={transferred}
              testID="core-evm-transfer-receipt-amount"
            />
            <Row
              size="sm"
              divider
              mono={false}
              label={t`Route`}
              value={coreEvmTransferRouteText(i18n, flow.direction)}
              testID="core-evm-transfer-receipt-route"
            />
            {flow.arrivalTxHash !== null && (
              <TxRow hash={flow.arrivalTxHash} url={flow.arrivalTxUrl} label={t`Transaction`} />
            )}
          </View>
          <View className="w-full gap-2">
            {doneButton}
            <Button
              testID="core-evm-transfer-new"
              variant="secondary"
              size="large"
              full
              onPress={onTransferMore}
            >
              {t`New transfer`}
            </Button>
          </View>
        </View>
      );
    case "failed":
      return (
        <View testID="core-evm-transfer-flow-failed" className="items-center gap-3.5 pb-2">
          <IconHero icon="close" tone="short" title={t`Transfer failed on HyperEVM`}>
            {i18n._(
              msg({
                message: `The HyperEVM transaction reverted, so ${ph({ transferred })} stayed in your HyperEVM wallet. Only the gas fee was spent.`,
              }),
            )}
          </IconHero>
          {flow.evmTxHash !== null && (
            <View className="w-full rounded-card bg-fill-2 px-3.5 py-1">
              <TxRow hash={flow.evmTxHash} url={flow.evmTxUrl} label={t`Transaction`} />
            </View>
          )}
          <View className="w-full">{doneButton}</View>
        </View>
      );
    case "unverified":
      return (
        <View testID="core-evm-transfer-flow-unverified" className="items-center gap-3.5 pb-2">
          <IconHero icon="alert-circle" tone="info" title={t`Transfer may have failed on HyperEVM`}>
            {i18n._(
              msg({
                message: `HyperCore sent ${ph({ transferred })}, but the token contract on HyperEVM is now rejecting this transfer, so it may not have arrived. Check your HyperEVM balance before transferring again.`,
              }),
            )}
          </IconHero>
          {flow.arrivalTxHash !== null && (
            <View className="w-full rounded-card bg-fill-2 px-3.5 py-1">
              <TxRow hash={flow.arrivalTxHash} url={null} label={t`Transaction`} />
            </View>
          )}
          <View className="w-full">{doneButton}</View>
        </View>
      );
    case "signing":
    case "processing":
    case "slow": {
      const slow = flow.phase === "slow";
      return (
        <View
          testID={slow ? "core-evm-transfer-flow-slow" : "core-evm-transfer-flow-processing"}
          className="gap-3.5 pb-2"
        >
          <View className="rounded-card bg-fill-2 px-3.5 py-1">
            <Row size="sm" label={t`Amount`} value={transferred} />
            <Row
              size="sm"
              divider
              mono={false}
              label={t`Route`}
              value={coreEvmTransferRouteText(i18n, flow.direction)}
            />
            {flow.evmTxHash !== null && (
              <TxRow hash={flow.evmTxHash} url={flow.evmTxUrl} label={t`Transaction`} />
            )}
          </View>
          <View className="flex-row items-center gap-2.5 px-1">
            <Spinner />
            <View className="flex-1 gap-0.5">
              <Text
                className={`text-body font-semibold ${slow ? "text-warning" : "text-foreground"}`}
              >
                {slow
                  ? t`Taking longer than usual`
                  : toEvm
                    ? t`Moving to HyperEVM`
                    : t`Moving to HyperCore`}
              </Text>
              <Text className="font-normal text-label text-muted-foreground">
                {slow ? t`We're still checking for it.` : t`Usually a few seconds`}
              </Text>
            </View>
          </View>
          <Text className="font-normal px-1 text-label text-muted-foreground">
            {t`You can close this window — the transfer keeps going in the background.`}
          </Text>
          {flow.canEndTracking && (
            <Pressable
              testID="core-evm-transfer-flow-hl-history-link"
              accessibilityRole="link"
              onPress={() => void Linking.openURL(flow.hlHistoryUrl)}
            >
              <Text className="font-normal px-1 text-label text-foreground">
                {t`Still not here? It may still arrive. Check your Hyperliquid history and balances before transferring again. ↗`}
              </Text>
            </Pressable>
          )}
          <View className="gap-2">
            <Button
              testID="core-evm-transfer-flow-close"
              variant="secondary"
              size="large"
              full
              onPress={onClose}
            >
              {t({ message: "Close", context: "dialog-action" })}
            </Button>
            {flow.canEndTracking && (
              <Button
                testID="core-evm-transfer-flow-end-tracking"
                variant="ghost"
                size="large"
                full
                onPress={onEndTracking}
              >
                {t`Stop tracking`}
              </Button>
            )}
          </View>
        </View>
      );
    }
  }
}
