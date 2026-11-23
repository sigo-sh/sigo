/**
 * Transaction Delay Protection —— L1 action 的 `expiresAfter` 单一来源（SIGLA-1022）。
 *
 * HL 协议：带 `expiresAfter`（ms epoch）的 action 过了该时刻即被拒，拒单消耗 5× 地址级限流；
 * user-signed action 不支持该字段（SDK 只在 L1 路径读 `defaultExpiresAfter`）。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#expires-after
 * 官方 App 缺省开、签名时刻 + 15s（testnet 实测 expiresAfter − nonce ≈ 14.6s），设置里可关；
 * 过期回执原文「Action already expired」：
 * https://hyperliquid.gitbook.io/hyperliquid-docs/support/faq/trade-outcome-looks-incorrect/what-does-action-already-expired-mean
 *
 * 只给 agent 签名的交易写路径注入：master 钱包签的 L1 action 要等人在钱包里确认，
 * 15s 窗口量的是「人的审阅时间」而不是网络 / 排队延迟，套上只会误拒。
 * 开关真值在 `@sigla/trade-settings`，由壳桥接进来。实例归壳（平台运行时，ADR-0323 §3），本文件只出工厂。
 */

/** 官方口径：签名时刻 + 15s。 */
export const TRANSACTION_EXPIRES_IN_MS = 15_000;

// 成员声明为函数属性（非方法）：`expiresAfter` 要脱离对象直接当提供者传给 exchange client。
export interface TransactionExpiry {
  readonly isEnabled: () => boolean;
  readonly setEnabled: (enabled: boolean) => void;
  /** 签名时刻调用：开 → `now + 15s`；关 → `undefined`（wire 不带该字段）。 */
  readonly expiresAfter: () => number | undefined;
}

export function createTransactionExpiry(now: () => number = Date.now): TransactionExpiry {
  // 缺省开：桥接落地前发出的写动作也受保护（与官方缺省一致）。
  let enabled = true;
  return {
    isEnabled: () => enabled,
    setEnabled: (next) => {
      enabled = next;
    },
    expiresAfter: () => (enabled ? now() + TRANSACTION_EXPIRES_IN_MS : undefined),
  };
}
