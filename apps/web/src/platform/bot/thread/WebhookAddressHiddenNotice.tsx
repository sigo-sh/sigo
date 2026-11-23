// 用户把 webhook 地址粘进聊天（ADR-0305 §10）：服务端在落库、进模型之前把令牌段换成占位，这里在那条消息下出系统提示。
// 不自动轮换（会让正在用的 alert 静默失效），只建议到 Routine 设置里重新生成。
import { useLingui } from "@lingui/react/macro";
import { ShieldAlert } from "lucide-react";

export function WebhookAddressHiddenNotice() {
  const { t } = useLingui();
  return (
    <div
      role="note"
      data-testid="webhook-address-hidden-notice"
      className="bg-fill-2 rounded-control text-label flex items-start gap-2 self-center px-3 py-2 leading-4"
    >
      <ShieldAlert className="text-warning mt-px size-3.5 shrink-0" aria-hidden="true" />
      <span className="text-muted-foreground">
        {t`A webhook address in your message was hidden, so your bot never saw it. Anyone who has the address can wake that routine: if it may have been exposed, generate a new one in the routine’s settings.`}
      </span>
    </div>
  );
}
