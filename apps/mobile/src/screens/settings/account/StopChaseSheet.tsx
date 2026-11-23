// 有本机活跃 Chase 时切换 / 添加前的确认 sheet（SIGLA-1437 的确认，SIGLA-1527 起由 Accounts 页拉起，ADR-0286 §3-1 2026-11-20 起由账户 sheet 的持有者拉起）：
// `useAccountsSheet` 持有控制器（ADR-0233）：取消 / 划走 = cancelled，什么都不动；confirmed 由调用方在 sheet 关闭完成后
// 接着做那次切换 / 添加（并带 `stopChaseSessions`）。条数现读切换闸，不收打开那一刻的快照。
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { Sheet, SheetHeader, type SheetController } from "../../../ui";
import { StopChaseConfirmBody } from "../../portfolio/StopChaseConfirmBody";

export function StopChaseSheet({
  controller,
  chaseCount,
}: {
  readonly controller: SheetController<void>;
  readonly chaseCount: number;
}) {
  const { t } = useLingui();
  return (
    <Sheet controller={controller} testID="stop-chase">
      <SheetHeader title={t`Stop Chase and switch?`} />
      <View className="px-5">
        <StopChaseConfirmBody
          chaseCount={chaseCount}
          onCancel={controller.cancel}
          onConfirm={() => controller.confirm()}
        />
      </View>
    </Sheet>
  );
}
