// read-identity 进入方式 + 显示名派生（mobile-portfolio-account-shell issue 01；ADR-0182 起只剩内置钱包）。
//
// mobile 账户来源只有两种（ADR-0182 决策 1，SIGLA-2077 修订）：助记词派生 / 导入私钥（本机密钥金库，`localWallet`）。
// 两者的身份都是活跃账户本身，没有可回水确认的登录会话。显示名派生四处复用（Header chip / 切换 Sheet /
// account-detail 标题 / receive 标题）。纯函数，可测。仅读身份不签名（ADR-0013）。
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import { shortenAddress, type Address } from "@sigla/shared-kernel";

export type LoginMethod = "localWallet";

/** 显示名派生的入参：已保存账户上的本地展示元数据（ADR-0173 决策 7）。 */
export interface DisplayNameInput {
  /** 用户在本机起的昵称：有则压过一切默认。 */
  readonly nickname?: string | undefined;
}

// 钱包显示名：昵称 → 截断地址（对齐官方 HL 无名时显示截断地址）→ 「Account」。
export function deriveWalletDisplayName(
  i18n: I18n,
  identity: DisplayNameInput,
  address?: Address,
): string {
  if (identity.nickname !== undefined) return identity.nickname;
  if (address !== undefined) return shortenAddress(address);
  return i18n._(
    msg({
      message: "Account",
      comment: "Generic wallet display name fallback.",
    }),
  );
}

// account-detail meta 卡的「Sign-in method」展示文案（ADR-0173 决策 7）。
export function loginMethodLabel(i18n: I18n, method: LoginMethod): string {
  switch (method) {
    case "localWallet":
      return i18n._(
        msg({
          message: "Keys on this device",
          comment:
            "Sign-in method label for a self-custody wallet whose keys are stored on this device.",
        }),
      );
  }
}
