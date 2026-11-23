/**
 * Ready CTA —— 登录就绪态的账户**快捷操作菜单**（非管理面，见 CONTEXT「账户状态面」）。
 *
 * 只放高频入口（jojo 稿 Trade.dc.html:92-129）：
 * - Master 身份行（截断地址 + 钱包类型 + copy / explorer，PopoverFrame 共用）
 * - 资金卡：Deposit（主操作）/ Withdraw 并排
 * - 交易状态行：Trading enabled · Orders auto-signed（Ready 即 agent 已授权，下单免签）
 * - 分隔线后菜单行：「设置」→ 账户管理页 `/settings`（agent 地址 / Builder Fee 授权 bps / Revoke /
 *   网络等低频只读明细的唯一归宿，不在 popover 重复承载）、Logout
 *
 * 图标统一用 lucide-react（工程图标规范，见 AccountSummaryView）。
 * settings 链接由 apps/web（Header）以组件形式注入（SettingsLink），保证客户端跳转
 * 无整页刷新 + locale-aware；contexts/account 不可 import apps/web 路由树（跨 context 铁律），
 * 故路由权归 app 壳，本包仅消费一个「渲染 children 的链接组件」契约。
 */
import type { ComponentType, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import type { SessionState } from "@sigla/account";

import { Logout } from "../Logout";
import { PopoverFrame } from "./shared/PopoverFrame";
import { PopoverFundsCard, PopoverSettingsRow } from "./shared/PopoverQuickActions";

/**
 * 注入式 settings 链接契约：app 壳传入一个渲染 children 的链接组件（内部用路由器
 * 的 Link 做客户端跳转），本包不感知具体路由 / 路由器实现。
 */
export type AccountSettingsLink = ComponentType<{
  children: ReactNode;
  className?: string;
  "data-testid"?: string;
}>;

interface Props {
  state: Extract<SessionState, { kind: "Ready" }>;
  logout: () => Promise<void>;
  onOpenDeposit: () => void;
  onOpenWithdraw: () => void;
  SettingsLink: AccountSettingsLink;
}

export function CTAReady({ state, logout, onOpenDeposit, onOpenWithdraw, SettingsLink }: Props) {
  return (
    <PopoverFrame
      address={state.masterAddress}
      menu={<PopoverSettingsRow SettingsLink={SettingsLink} />}
      footer={<Logout onClick={logout} />}
    >
      <PopoverFundsCard onOpenDeposit={onOpenDeposit} onOpenWithdraw={onOpenWithdraw} />

      <div
        className="text-label flex items-center gap-2 px-1 leading-4"
        data-testid="account-popover-trading-status"
      >
        <span aria-hidden className="bg-long size-1.5 shrink-0 rounded-full" />
        <span className="text-foreground">
          <Trans>Trading enabled</Trans>
        </span>
        <span className="text-muted-foreground ml-auto">
          <Trans>Orders auto-signed</Trans>
        </span>
      </div>
    </PopoverFrame>
  );
}
