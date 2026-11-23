// 下单确认 sheet（ADR-0233 功能自持原生 sheet）—— 由下单动作面（`PerpsOrderActions`）声明，控制器来自
// `usePerpsPlaceOrderActions().confirmSheet`。**纯呈现**（ADR-0108 决策 6）：要不要确认、门、in-flight、
// 真提交全在 `usePlaceOrderAction().run()` 里，本 sheet 只把用户的「确认」回接给那个 run，并在确认后就地转 spinner。
//
// 结算：确认 = 主体的 `confirm()`（恰好生效一次）；取消 = 划走 / 遮罩 / 返回键 / 让位 / 卸载，全部由
// sheet 会话按 `cancelled` 结算（不再靠「body 卸载即取消」）。sheet 在 run() 落地后由调用方收起，结果
// toast 等 sheet 原生关闭完成（idle）后才露面——两者不会同帧叠现。
import { useState } from "react";
import { View } from "react-native";

import { useMaxSlippageBps } from "@sigla/trade-settings";

import { Sheet, type SubjectSheet } from "../../../../ui";
import { useDontShowOrderConfirmAgain } from "../../DontShowAgainRow";
import type { PerpsOrderConfirmRequest } from "../usePerpsPlaceOrderActions";
import { ConfirmSheet } from "./ConfirmSheet";

export function OrderConfirmSheet({
  sheet,
}: {
  readonly sheet: SubjectSheet<PerpsOrderConfirmRequest, void>;
}) {
  return (
    <Sheet controller={sheet.controller} testID="order-confirm-native-sheet">
      {sheet.subject !== null && (
        <OrderConfirmContent request={sheet.subject} onClose={() => sheet.controller.cancel()} />
      )}
    </Sheet>
  );
}

function OrderConfirmContent({
  request,
  onClose,
}: {
  readonly request: PerpsOrderConfirmRequest;
  readonly onClose: () => void;
}) {
  const { pending } = request;
  // body 每次呈现重新挂载（sheet 懒挂载），spinner 态不会带到下一次确认。
  const [submitting, setSubmitting] = useState(false);
  // 用户可调的市价保护上限（SIGLA-486）：与 order ticket 消费的是同一个共享 store，
  // 确认页读它只为**展示**，不参与任何金融派生（保护价仍由 controller 裁决算）。
  const maxSlippageBps = useMaxSlippageBps();
  // 「不再提示」与交易设置面的 `Order confirmation` 是同一个共享值的两种呈现（正 / 反），
  // 取反收在共享 hook 里；读它是反应式的，勾选后开关立刻回弹到新态。
  const { isDontShowAgain, setDontShowAgain } = useDontShowOrderConfirmAgain();

  return (
    // 下滑 / 遮罩 / Android 返回键仍由 sheet 会话按取消结算；顶栏左侧关闭走同一条 cancel。
    <View className="px-5">
      <ConfirmSheet
        market={pending.market}
        side={pending.side}
        fields={pending.fields}
        verdict={pending.verdict}
        confirmation={pending.confirmation}
        maxSlippageBps={maxSlippageBps}
        isDontShowAgain={isDontShowAgain}
        onDontShowAgainChange={setDontShowAgain}
        isSubmitting={submitting}
        onConfirm={() => {
          setSubmitting(true);
          request.confirm();
        }}
        onClose={onClose}
      />
    </View>
  );
}
