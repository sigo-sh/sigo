/**
 * withdrawalDraft — 「这张提现表填好了没有」的**唯一判据**（纯函数，零 I/O，可脱 React 单测）。
 *
 * 🔴 **为什么是领域规则而不是渲染细节**：CTA 的每一档都对应一条**钱的安全线**——地址非法即拦
 * （填错不可逆）、余额不足即拦（别发起一笔注定失败的提现）。写在组件里意味着「能不能提交」与
 * 「按钮显示什么」是两处各自判断的，而它们一旦漂开，表现就是**一个可点的按钮配一句「请填地址」**。
 *
 * ⚠️ **地址校验只对 EVM 成立**（`isAddress` + EIP-55）——这正是 v1 只放 EVM 目的地的理由
 * （ADR-0082 决策 7）：Solana / Tron / Bitcoin 各要一套校验器，而「Use connected」那道防手滑主闸
 * 在那些链上根本不成立（用户连的钱包不是那些链的地址）。
 *
 * React-free（domain 层铁律）。viem 在此**只当纯校验原语用**（`isAddress`），不碰任何 I/O。
 */
import type BigNumber from "bignumber.js";
import { isAddress } from "viem";

import type { Address } from "@sigla/shared-kernel";

/**
 * 提交被拦下的原因（`null` = 可提交）。**顺序即 CTA 文案阶梯的顺序**——从「还没填」到「填错了」，
 * 用户按屏幕从上往下填，报错也该按同一个顺序出现。
 */
export type WithdrawalBlock =
  /** 收款地址还空着。 */
  | "recipient"
  /** 收款地址不是一个合法的 EVM 地址（含 EIP-55 校验和不匹配）。 */
  | "recipient-invalid"
  /** 金额还空着或为 0。 */
  | "amount"
  /** 金额超过 pUSD 余额。 */
  | "balance"
  /** 还没选收款币。**初始即未选**——钱的去向必须是用户主动决定的。 */
  | "token"
  /** 还没选收款链。 */
  | "chain";

export interface WithdrawalDraftInput {
  /** 用户手填的收款地址原文（未 trim 也没关系，本函数自己处理）。 */
  readonly recipient: string;
  /** 金额（human 单位 pUSD）；调用方已用 `safeBN` 归一。 */
  readonly amount: BigNumber;
  /** 当前账户 pUSD 余额；`undefined` = 还没读到 ⇒ **不判余额不足**（读不到不等于没钱）。 */
  readonly balance: BigNumber | undefined;
  /** 出金账户地址——用来识别「提给自己的 Polymarket 账户」这种白花一次签名的操作。 */
  readonly account: string | undefined;
  /**
   * 目的地（币 + 链）的填写状态。**两个轴分别可以是「还没选」**——初始即如此，
   * 钱的去向必须是用户主动决定的，不是被一个默认值替他决定的（ADR-0082 user story 26）。
   */
  readonly selection: { readonly symbol: string | null; readonly chainId: string | null };
}

export interface WithdrawalDraft {
  /** `null` = 可提交。 */
  readonly block: WithdrawalBlock | null;
  readonly canSubmit: boolean;
  /** 校验通过的收款地址（可提交时非 null）——**下游只接受这个**，不接受输入框原文。 */
  readonly recipient: Address | null;
  /**
   * ⚠️ **软警告**（不拦）：收款地址就是出金账户自己。钱会原地转一圈、白花一次签名与一次桥费。
   * 不拦是因为它不是**错误**——只是几乎肯定不是用户想要的。
   */
  readonly isSelfTransfer: boolean;
}

export function withdrawalDraft(input: WithdrawalDraftInput): WithdrawalDraft {
  const { recipient: raw, amount, balance, account, selection } = input;
  const trimmed = raw.trim();
  // `isAddress` 是类型守卫（含 EIP-55 校验和）⇒ 窄化后**无需断言**，`Address` 与它窄出来的
  // `0x${string}` 同型。加 `as Address` 会被 lint 判为多余断言。
  const valid = isAddress(trimmed);
  const recipient: Address | null = valid ? trimmed : null;

  const block: WithdrawalBlock | null =
    trimmed === ""
      ? "recipient"
      : !valid
        ? "recipient-invalid"
        : !amount.isGreaterThan(0)
          ? "amount"
          : balance !== undefined && amount.isGreaterThan(balance)
            ? "balance"
            : selection.symbol === null
              ? "token"
              : selection.chainId === null
                ? "chain"
                : null;

  return {
    block,
    canSubmit: block === null,
    recipient,
    isSelfTransfer:
      recipient !== null &&
      account !== undefined &&
      recipient.toLowerCase() === account.toLowerCase(),
  };
}
