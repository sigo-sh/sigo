// 策略页 ⋯ → Delete（2026-11-23 策略稿裁决 #5，稿 `mobile-strategy` confirm=delete）：iOS 系统破坏性确认（同同事删 Bot 的
// useConfirmDestructive），粗体标题 + 后果句 + 红色「Delete strategy」。有活跃部署时删不了：系统菜单不支持置灰（底座不改），点了只提示
// 先停掉；服务端仍以 409 兜底。删掉后回策略列表。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useDeleteStrategy, type StrategyOwnerSession } from "@sigla/strategy";
import { readStrategyError } from "@sigla/strategy/shell";

import { notify } from "../../../platform/feedback/feedback";
import { hapticError, hapticSuccess } from "../../../platform/haptics/haptics";
import { useConfirmDestructive } from "../../../ui";

export function useDeleteStrategyConfirm(session: StrategyOwnerSession) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const remove = useDeleteStrategy(session);
  const confirmDestructive = useConfirmDestructive();
  const stopFirst = t`Stop its deployments first.`;

  const deleteNow = (scriptId: string, name: string) => {
    if (remove.isPending) return;
    remove.mutate(scriptId, {
      onSuccess: () => {
        hapticSuccess();
        notify(i18n._(msg({ message: `Deleted ${ph({ name })}` })), "success");
        router.navigate("/strategies");
      },
      onError: (error) => {
        hapticError();
        notify(
          readStrategyError(error).code === "STRATEGY_HAS_ACTIVE_DEPLOYMENTS"
            ? stopFirst
            : t`Couldn’t delete the strategy. Please try again.`,
          "error",
        );
      },
    });
  };

  return (strategy: {
    readonly scriptId: string;
    readonly name: string;
    readonly hasActiveDeployments: boolean;
  }) => {
    if (strategy.hasActiveDeployments) {
      notify(stopFirst, "info");
      return;
    }
    confirmDestructive({
      title: i18n._(msg({ message: `Delete ${ph({ name: strategy.name })}?` })),
      message: t`Its versions, backtests and stopped deployments are deleted. Live trades stay in your Hyperliquid trade history. This can’t be undone.`,
      confirmLabel: t`Delete strategy`,
      onConfirm: () => deleteNow(strategy.scriptId, strategy.name),
    });
  };
}
