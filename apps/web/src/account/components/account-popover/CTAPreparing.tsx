/**
 * Preparing CTA —— 已认证、master 钱包尚未就绪（embedded wallet 创建中 / 钱包列表未收敛）。
 *
 * 承接旧 `SignedOut(认证后确无 master)` 的错误退化：登录后**不再闪「连接钱包」**，改显中性
 * spinner + 登出逃生口。trigger 优先显登录身份（邮箱登录显邮箱，外部钱包暂空），yellow 点表
 * 「工作中」，与 CTAResolving 一致；区别在本态尚无 master 地址、无「重试」（还没到链上解析）。
 *
 * 用现有输入无法区分「瞬态创建中」与「真断开」——真断开这一罕见路径退化为「转圈 + 可登出」，
 * 登出即回到 SignedOut 重连。参见 ADR-0055 Addendum。
 */
import { Trans } from "@lingui/react/macro";

import { Logout } from "../Logout";
import { PopoverFrame } from "./shared/PopoverFrame";

interface Props {
  logout: () => Promise<void>;
}

export function CTAPreparing({ logout }: Props) {
  return (
    <PopoverFrame
      statusDot="yellow"
      footer={<Logout dataTestId="account-popover-disconnect" onClick={logout} />}
    >
      <div className="bg-card text-muted-foreground rounded-container text-label flex flex-col gap-2 p-3">
        <span className="text-foreground">
          <Trans>Preparing your account…</Trans>
        </span>
        <span>
          <Trans>Waiting for your wallet to be ready…</Trans>
        </span>
      </div>
    </PopoverFrame>
  );
}
