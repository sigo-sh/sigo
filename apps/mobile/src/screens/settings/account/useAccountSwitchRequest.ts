// 「切到某账户 / 添加账户」请求的前置闸编排（SIGLA-1437，账户 sheet 的持有者接线 `useAccountsSheet` 用）：
// 裁决归切换命令 `gate()`，这里只负责呈现——有本机活跃 Chase ⇒ 先拉「将停止 N 个 Chase」确认 sheet，
// 取消即什么都不动；被闸拒绝 / 失败走同一份报错文案。调用方渲染 `<StopChaseSheet controller={stopChaseSheet}>`。
import type { AccountSwitchOutcome, SavedAccount } from "@sigla/account";

import { accountSwitcher, useAccountSwitchGate } from "../../../platform/auth/accountSwitch";
import {
  releaseAccountScopedLeave,
  suppressAccountScopedLeave,
} from "../../../platform/navigation/accountSwitchLeave";
import { useSheet } from "../../../ui";
import { useReportAccountSwitchRejection } from "../../portfolio/useReportAccountSwitchRejection";

export type AccountSwitchAction =
  { readonly kind: "switch"; readonly account: SavedAccount } | { readonly kind: "add" };

export function useAccountSwitchRequest({
  onSwitched,
  onAdd,
}: {
  /** 切换命令落地（含「已是活跃账户」）后调用；被拒走统一报错，不调。 */
  readonly onSwitched: (outcome: AccountSwitchOutcome) => void;
  /** 添加入口过闸后的导航（新账户即成为活跃账户，故同样过闸）。 */
  readonly onAdd: () => void;
}) {
  const gate = useAccountSwitchGate();
  const reportGateRejection = useReportAccountSwitchRejection();
  const stopChaseSheet = useSheet();

  const proceed = (action: AccountSwitchAction, stopChaseSessions: boolean) => {
    if (action.kind === "switch") {
      // 先压住「切账户即离开」：切换同步落定，本人页的 effect 会早于下面的 then。
      // 成功的回首页由 `onSwitched` 做，并在导航提交后放开；失败 / 已是当前账户这里放开。
      suppressAccountScopedLeave();
      accountSwitcher.switchTo(action.account.address, { stopChaseSessions }).then(
        (outcome) => {
          onSwitched(outcome);
          if (outcome !== "switched") releaseAccountScopedLeave();
        },
        (error: unknown) => {
          releaseAccountScopedLeave();
          reportGateRejection(error);
        },
      );
      return;
    }
    // 二级页里各流程提交时命令自身的闸照旧。
    try {
      accountSwitcher.passGate({ stopChaseSessions });
    } catch (error) {
      reportGateRejection(error);
      return;
    }
    onAdd();
  };

  const request = async (action: AccountSwitchAction) => {
    if (gate.kind !== "confirmStopChase") {
      proceed(action, false);
      return;
    }
    // 关闭完成后才结算：切换 / 跳转发生在确认 sheet 离场之后；切换命令自身会再过一次闸。
    const outcome = await stopChaseSheet.present();
    if (outcome.status === "confirmed") proceed(action, true);
  };

  return { gate, request, stopChaseSheet };
}
