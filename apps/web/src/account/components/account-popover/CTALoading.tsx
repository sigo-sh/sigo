/**
 * Initializing CTA —— 钱包栈加载中、身份未知（providerReady=false）。
 *
 * 渲染一颗中性 spinner chip（**非**「连接钱包」按钮）：冷启动 / 硬刷新时老用户不再闪
 * 「连接钱包」→ 地址。身份未定，无登出逃生口（还没登录任何东西）。已认证待钱包就绪那段
 * 走 {@link ./CTAPreparing}（带登出逃生口）。参见 ADR-0055 Addendum。
 */
import { Loader2 } from "lucide-react";

export function CTALoading() {
  return (
    <div
      data-testid="account-popover-loading"
      className="ml-1 flex h-8 items-center px-2"
      aria-busy
    >
      <Loader2 className="text-muted-foreground size-4 animate-spin" />
    </div>
  );
}
