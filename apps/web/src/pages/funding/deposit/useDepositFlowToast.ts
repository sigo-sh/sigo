/**
 * useDepositFlowToast — 把当前账户的 Deposit Flow 投影成角落 toast 的一条（ADR-0155）。
 *
 * 与 `DepositDialogHost` 读同一条 Flow（`@sigla/funds` 的 `useDepositFlow`）；没有 Flow 时返回 `null`。
 * 手动关掉的作用域按「账户 ×（签名 / 入账中（含较慢）/ 已到账 / 已回滚）」分：关掉入账中的 toast，到账时仍会再出现
 * ——入账页承诺过「到账会通知你」。
 */
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import { useMasterAddress } from "@sigla/account";
import { useDepositFlow, type DepositFlowView } from "@sigla/funds";

import { useFundingDialogOpen, useOpenDeposit } from "@/platform/shell/fundingDialogStore";

import type { FundingFlowToastItem } from "../FundingFlowToastStack";
import {
  formatDepositAmount,
  useDepositDestinationLabel,
  useDepositSourceChainLabel,
} from "./depositFlowLabels";

export function useDepositFlowToast(): FundingFlowToastItem | null {
  const { i18n } = useLingui();
  const masterAddress = useMasterAddress();
  const { flow } = useDepositFlow(masterAddress);
  const dialogOpen = useFundingDialogOpen("deposit");
  const openDeposit = useOpenDeposit();
  const destinationLabel = useDepositDestinationLabel(flow?.destination ?? null);
  const sourceChainLabel = useDepositSourceChainLabel(flow?.sourceNetwork ?? "arbitrum");
  if (flow === null) return null;

  // 带上账户：同设备切账户后，另一账户的 Flow 不会继承前一账户的「已关掉」。
  const scopePrefix = masterAddress ?? "";
  const base = { kind: "deposit" as const, isHidden: dialogOpen, onOpen: openDeposit };
  return {
    ...base,
    ...depositToastCopy(i18n, flow, scopePrefix, destinationLabel, sourceChainLabel),
  };
}

/**
 * 按阶段出 toast 文案与关掉作用域。
 * module-scope helper 收 i18n：React Compiler 不支持带插值的 tagged template（i18n-visible-source 闸）。
 */
function depositToastCopy(
  i18n: I18n,
  flow: DepositFlowView,
  scopePrefix: string,
  destinationLabel: string,
  chain: string,
): Omit<FundingFlowToastItem, "kind" | "isHidden" | "onOpen"> {
  switch (flow.phase) {
    case "signing": {
      const amount = formatDepositAmount(flow.amount, flow.asset);
      return {
        dismissScope: `${scopePrefix}:signing`,
        tone: "progress",
        title: i18n._(msg`Confirm in your wallet`),
        description: i18n._(msg`Approve the transfer of ${amount} on ${chain}.`),
      };
    }
    case "crediting":
    case "slow": {
      const amount = formatDepositAmount(flow.amount, flow.asset);
      return {
        dismissScope: `${scopePrefix}:crediting`,
        tone: "progress",
        title: i18n._(msg`Depositing ${amount}…`),
        description:
          flow.phase === "slow"
            ? i18n._(msg`Taking longer than usual`)
            : flow.creditEta === "seconds"
              ? i18n._(msg`Crediting to ${destinationLabel} · a few seconds`)
              : i18n._(msg`Crediting to ${destinationLabel} · ~1 min`),
      };
    }
    case "credited": {
      const amount = formatDepositAmount(flow.creditedAmount ?? flow.amount, flow.asset);
      return {
        dismissScope: `${scopePrefix}:credited`,
        tone: "success",
        title: i18n._(msg`${amount} received`),
        description: i18n._(msg`Ready to trade`),
      };
    }
    case "reverted":
      return {
        dismissScope: `${scopePrefix}:reverted`,
        tone: "warning",
        title: i18n._(msg`Deposit failed`),
        description: i18n._(msg`Transaction reverted on ${chain}. No funds were moved.`),
      };
  }
}
