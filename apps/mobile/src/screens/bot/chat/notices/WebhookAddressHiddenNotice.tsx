// 用户把 webhook 地址粘进聊天（ADR-0305 §10）：服务端在落库、进模型之前把令牌段换成占位，这里在那条消息下出系统提示。
// 不自动轮换（会让正在用的 alert 静默失效），只建议到 Routine 设置里重新生成。
import { useLingui } from "@lingui/react/macro";

import { Callout } from "../../../../ui";

export function WebhookAddressHiddenNotice() {
  const { t } = useLingui();
  return (
    <Callout testID="webhook-address-hidden-notice" tone="warning" size="sm">
      {t`A webhook address in your message was hidden, so your bot never saw it. Anyone who has the address can wake that routine: if it may have been exposed, generate a new one in the routine’s settings.`}
    </Callout>
  );
}
