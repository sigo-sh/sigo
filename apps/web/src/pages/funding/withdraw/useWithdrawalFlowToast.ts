/**
 * useWithdrawalFlowToast — 把当前账户的 Withdrawal Flow 投影成角落 toast 的一条（ADR-0156 决策 6）。
 *
 * 读的是 `@sigla/funds` 的只读投影 `useWithdrawalFlowView`（与 `WithdrawDialogHost` 同一条 Flow）：
 * 核实 / 到账检测由常驻的弹窗宿主持有，toast 不再挂一份，免得目标链 RPC 与 HL info 轮询翻倍。
 * 没有 Flow 时返回 `null`。
 *
 * 手动关掉的作用域按「账户 ×（签名 / 确认中 / 无法确认 / 无法确认到账 / 处理中（含较慢）/ 已到账）」分：
 * 关掉「Withdrawing…」后转较慢不复现，到账时重新出现「arrived」；确认中转无法确认、处理中转无法确认到账
 * 也会重新出现——那一步要用户自己去核对，不能被之前的关掉吞掉。
 */
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import { useMasterAddress } from "@sigla/account";
import { useWithdrawalFlowView, type WithdrawalFlowView } from "@sigla/funds";

import { useFundingDialogOpen, useOpenWithdraw } from "@/platform/shell/fundingDialogStore";

import type { FundingFlowToastItem } from "../FundingFlowToastStack";
import { formatWithdrawAmount, useWithdrawTargetChainLabel } from "./withdrawFlowLabels";

export function useWithdrawalFlowToast(): FundingFlowToastItem | null {
  const { i18n } = useLingui();
  const masterAddress = useMasterAddress();
  const flow = useWithdrawalFlowView(masterAddress);
  const dialogOpen = useFundingDialogOpen("withdraw");
  const openWithdraw = useOpenWithdraw();
  // 与阶段页同一口径（按 Flow 的目标网络取链名）。
  const targetChainLabel = useWithdrawTargetChainLabel(flow?.targetNetwork ?? "arbitrum");
  if (flow === null) return null;

  // 带上账户：同设备切账户后，另一账户的 Flow 不会继承前一账户的「已关掉」。
  const scopePrefix = masterAddress ?? "";
  const base = { kind: "withdraw" as const, isHidden: dialogOpen, onOpen: openWithdraw };
  return { ...base, ...withdrawalToastCopy(i18n, flow, scopePrefix, targetChainLabel) };
}

/**
 * 按阶段出 toast 文案与关掉作用域。
 * module-scope helper 收 i18n：React Compiler 不支持带插值的 tagged template（i18n-visible-source 闸）。
 */
function withdrawalToastCopy(
  i18n: I18n,
  flow: WithdrawalFlowView,
  scopePrefix: string,
  targetChainLabel: string,
): Omit<FundingFlowToastItem, "kind" | "isHidden" | "onOpen"> {
  const amount = formatWithdrawAmount(flow.amount, flow.asset);
  switch (flow.phase) {
    case "signing":
      return {
        dismissScope: `${scopePrefix}:signing`,
        tone: "progress",
        title: i18n._(msg`Confirm in your wallet`),
        description:
          flow.signingStep?.phase === "transfer"
            ? i18n._(
                msg`Move funds from Spot to Perps to withdraw ${amount} to ${targetChainLabel}.`,
              )
            : i18n._(msg`Approve the withdrawal of ${amount} to ${targetChainLabel}.`),
      };
    case "confirming":
      return {
        dismissScope: `${scopePrefix}:confirming`,
        tone: "progress",
        title: i18n._(msg`Confirming your withdrawal…`),
        description: i18n._(msg`Please don't withdraw again yet.`),
      };
    case "unverified":
      if (flow.unverifiedReason === "arrival") {
        return {
          dismissScope: `${scopePrefix}:unverified-arrival`,
          tone: "warning",
          title: i18n._(msg`We couldn't confirm your withdrawal arrived`),
          description: i18n._(
            msg`Check your ${targetChainLabel} balance before withdrawing again.`,
          ),
        };
      }
      return {
        dismissScope: `${scopePrefix}:unverified`,
        tone: "warning",
        title: i18n._(msg`We couldn't confirm your withdrawal`),
        description: i18n._(msg`Check your Hyperliquid history before withdrawing again.`),
      };
    case "processing":
    case "slow":
      return {
        dismissScope: `${scopePrefix}:processing`,
        tone: "progress",
        title: i18n._(msg`Withdrawing ${amount}…`),
        description:
          flow.phase === "slow"
            ? i18n._(msg`Taking longer than usual`)
            : flow.arrivalEta === "seconds"
              ? i18n._(msg`Moving to ${targetChainLabel} · a few seconds`)
              : flow.arrivalEta === "aboutAMinute"
                ? i18n._(msg`Moving to ${targetChainLabel} · ~1 min`)
                : i18n._(msg`Moving to ${targetChainLabel} · ~5 min`),
      };
    case "arrived": {
      const arrivedAmount = formatWithdrawAmount(flow.arrivedAmount ?? flow.amount, flow.asset);
      return {
        dismissScope: `${scopePrefix}:arrived`,
        tone: "success",
        title: i18n._(msg`${arrivedAmount} arrived on ${targetChainLabel}`),
        description: i18n._(msg`Available in your wallet`),
      };
    }
  }
}
