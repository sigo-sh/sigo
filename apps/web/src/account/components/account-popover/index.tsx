/**
 * AccountPopover dispatcher。
 *
 * Header 右侧账户入口，根据 `SessionState`（ADR-0055 + Addendum）派发到对应 CTA：
 *
 * - Initializing             → 中性 spinner chip（设备会话从 IndexedDB 读出前，冷启动/硬刷新不闪「Log in」）
 * - SignedOut                → 「Log in」按钮（**唯一**该态，打开扫码登录弹窗）
 * - Preparing                → 中性 spinner + 登出逃生口（已认证、master 待就绪；登录后不闪「连接钱包」）
 * - WrongRole                → 红色错误提示 + 断开
 * - Resolving                → spinner 过渡态 + 重试（含「已登录刷新页」的首刷解析，不再闪连接按钮）
 * - NeedsApproval            → 「开启交易」合并 CTA（按 missing 连签 agent/fee，见 CTAEnableTrading）
 * - Ready                    → 快捷操作菜单（master 地址 + copy、Deposit/Withdraw、跳
 *                              /settings 的「设置」、Logout；低频管理明细归账户管理页）
 *
 * 本组件不写业务逻辑：state 来自 `useHyperliquidAuth()`（AuthSession 快照），
 * 合并签名走 useEnableTrading（AuthSession.enableTrading 薄绑定）。
 */
import { useHyperliquidAuth } from "@/platform/auth";
import { useFavoriteLogoutGuard } from "@/platform/favorites/useFavoriteLogoutGuard";

import { usePairedLogoutFeedback } from "../paired-phone/usePairedLogoutFeedback";
import { AccountPopoverSlotsProvider, type AccountPopoverSlots } from "./AccountPopoverSlots";
import { CTAConnect } from "./CTAConnect";
import { CTAEnableTrading } from "./CTAEnableTrading";
import { CTALoading } from "./CTALoading";
import { CTAPreparing } from "./CTAPreparing";
import { CTAReady, type AccountSettingsLink } from "./CTAReady";
import { CTAResolving } from "./CTAResolving";
import { CTAWrongRole } from "./CTAWrongRole";

interface AccountPopoverProps {
  readonly onOpenDeposit: () => void;
  readonly onOpenWithdraw: () => void;
  /** settings 链接组件，由 app 壳注入（客户端跳转、locale-aware）；见 CTAReady AccountSettingsLink。 */
  readonly SettingsLink: AccountSettingsLink;
  /** 壳侧插槽（trigger / 弹出方位 / 额外菜单行），见 AccountPopoverSlots。 */
  readonly slots?: AccountPopoverSlots;
}

export function AccountPopover({
  onOpenDeposit,
  onOpenWithdraw,
  SettingsLink,
  slots,
}: AccountPopoverProps) {
  return (
    <AccountPopoverSlotsProvider value={slots ?? {}}>
      <AccountPopoverBody
        onOpenDeposit={onOpenDeposit}
        onOpenWithdraw={onOpenWithdraw}
        SettingsLink={SettingsLink}
      />
    </AccountPopoverSlotsProvider>
  );
}

function AccountPopoverBody({
  onOpenDeposit,
  onOpenWithdraw,
  SettingsLink,
}: Omit<AccountPopoverProps, "slots">) {
  const auth = useHyperliquidAuth();
  const state = auth.state;
  const refresh = () => auth.refresh();
  const logoutFeedback = usePairedLogoutFeedback();
  // 主动退出先收口收藏（SIGLA-1709）：有待同步修改先确认，再清本浏览器的该用户收藏缓存。
  const logout = useFavoriteLogoutGuard(() => auth.logout().catch(logoutFeedback));

  switch (state.kind) {
    case "Initializing":
      // Initializing 只发生在本机会话 / agent 槽位从 IndexedDB 读出之前，读完未登录即 SignedOut。
      return <CTALoading />;
    case "SignedOut":
      return <CTAConnect />;
    case "Preparing":
      return <CTAPreparing logout={logout} />;
    case "WrongRole":
      return <CTAWrongRole state={state} logout={logout} />;
    case "Resolving":
      return <CTAResolving state={state} refresh={refresh} logout={logout} />;
    case "NeedsApproval":
      return (
        <CTAEnableTrading
          state={state}
          logout={logout}
          onOpenDeposit={onOpenDeposit}
          onOpenWithdraw={onOpenWithdraw}
          SettingsLink={SettingsLink}
        />
      );
    case "Ready":
      return (
        <CTAReady
          state={state}
          logout={logout}
          onOpenDeposit={onOpenDeposit}
          onOpenWithdraw={onOpenWithdraw}
          SettingsLink={SettingsLink}
        />
      );
  }
}
