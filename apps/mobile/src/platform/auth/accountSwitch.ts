// 账户切换命令的壳内单例（ADR-0173 决策 5）—— 注入已保存账户注册表 + 本地钱包命令（SIGLA-1483）+
// 切换前置闸（在途写动作 / 本机 Chase，SIGLA-1437）+ 账户面收起（打开的 sheet、排队 / 在屏的反馈 toast 都对着旧账户）+
// 删除账户时删本机 agent key（SIGLA-1438）。mobile 没有内嵌会话库与外部钱包（ADR-0182），两个 port 都不注入。
// 屏只经这里切换 / 读切换态；AuthSession 由 MobileAccountProvider 登记作废口
// （会话在组件内创建，故作废经登记转调，命令本身仍是唯一编排点）。
import { useSyncExternalStore } from "react";

import type { AccountSwitchGate, AccountSwitchState } from "@sigla/account";
import { createAccountSwitcher } from "@sigla/account/shell";
import type { Address } from "@sigla/shared-kernel";

import { dismissAllSheets } from "../../ui";
import { discardFeedback, setFeedbackSuppressed } from "../feedback/feedback";
import { localWalletCommands } from "../key-vault/localWallets";
import { chaseSessionsPort, tradingWritesInFlight } from "./accountSwitchGuards";
import { savedAccountRegistry } from "./activeAccountStore";
import { forgetAccountLocalState } from "./forgetAccountLocalState";

const sessionInvalidators = new Set<() => void>();

/** MobileAccountProvider 登记 AuthSession 的作废口（在途连签作废、Ready 撤回）。 */
export function registerSessionInvalidator(invalidate: () => void): () => void {
  sessionInvalidators.add(invalidate);
  return () => {
    sessionInvalidators.delete(invalidate);
  };
}

export const accountSwitcher = createAccountSwitcher({
  registry: savedAccountRegistry,
  localWallets: localWalletCommands,
  invalidateSession: () => {
    for (const invalidate of sessionInvalidators) invalidate();
  },
  guards: { inFlightWrites: tradingWritesInFlight, chase: chaseSessionsPort },
  // 先丢反馈再收 sheet：sheet 开着时排队的 toast 会在 sheet 退场那一刻发布到新账户界面上。
  // 整栈收起（ADR-0233）：功能自持的原生 sheet 与迁移期旧宿主一并关闭（按取消结算），排队 / 等呈现位的请求作废——
  // 它们都对着旧账户，不能在新账户上接续。
  resetAccountSurfaces: () => {
    discardFeedback();
    dismissAllSheets();
  },
  // 通知失败也继续删该 master 在所有网络的 agent key；失败由移除命令收尾后统一反馈。
  forgetLocalState: (account) => forgetAccountLocalState(account.address),
});

// 切换中（身份未定）到来的反馈都出自旧账户：压住通道，回到 idle 再放开（失败提示在 idle 之后发出，不受影响）。
accountSwitcher.subscribe(() =>
  setFeedbackSuppressed(accountSwitcher.state().phase === "switching"),
);

export function useAccountSwitchState(): AccountSwitchState {
  return useSyncExternalStore(accountSwitcher.subscribe, accountSwitcher.state);
}

/** 切换前置闸此刻的裁决（切换入口置灰 / 说明原因 / 弹 Chase 确认）。 */
export function useAccountSwitchGate(): AccountSwitchGate {
  return useSyncExternalStore(accountSwitcher.subscribe, accountSwitcher.gate);
}

const GATE_OPEN: AccountSwitchGate = { kind: "open" };

/** 删除某账户的前置闸（不碰活跃会话的删除恒开，见 `removalGate`）；地址未知 ⇒ 开（删除本身会拒）。 */
export function useAccountRemovalGate(address: Address | undefined): AccountSwitchGate {
  return useSyncExternalStore(accountSwitcher.subscribe, () =>
    address === undefined ? GATE_OPEN : accountSwitcher.removalGate(address),
  );
}

/** 隐藏某账户的前置闸（隐藏非活跃账户恒开，见 `hideGate`）；地址未知 ⇒ 开（隐藏本身会拒）。 */
export function useAccountHideGate(address: Address | undefined): AccountSwitchGate {
  return useSyncExternalStore(accountSwitcher.subscribe, () =>
    address === undefined ? GATE_OPEN : accountSwitcher.hideGate(address),
  );
}
