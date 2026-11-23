/**
 * Funds 通用账本条目——HL `userNonFundingLedgerUpdates` 解码后的领域形态（ADR-0155 决策 2、ADR-0156）。
 *
 * 同一个账本源同时服务充值到账检测与提现核实，各流程的匹配器自取所需的 delta 形态；
 * 这里只收匹配器实际用到的类型，其余类型在 infrastructure 解码时丢弃。金额在 wire 上是字符串。
 * 文档：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
 */
export type FundsLedgerDelta =
  | { readonly type: "deposit"; readonly usdc: string }
  | {
      readonly type: "send";
      readonly user: string;
      readonly destination: string;
      readonly token: string;
      readonly amount: string;
      /** 出站 `send` 的签名 nonce（十进制字符串；提现核实的精确关联键）；缺省为 `null`。 */
      readonly nonce: string | null;
      /** HyperCore 按原生代币（HYPE）收的费用（HyperEVM 提现回执用，ADR-0159 决策 5）；缺省为 `null`。 */
      readonly nativeTokenFee: string | null;
    }
  /**
   * HyperEVM → HyperCore 入金：该资产 system address → 本账户（ADR-0158；
   * docs/spikes/hl-hyperevm-deposit-ledger-shape/FINDINGS.md）。
   */
  | {
      readonly type: "spotTransfer";
      readonly user: string;
      readonly destination: string;
      readonly token: string;
      readonly amount: string;
    }
  /** Legacy 提现（`withdraw3`）：只在 Arbitrum finalize 后出现，`nonce` = 签名 nonce × 1000。 */
  | {
      readonly type: "withdraw";
      /** 实到额（提交额 − fee）。 */
      readonly usdc: string;
      readonly fee: string;
      readonly nonce: string;
    };

export interface FundsLedgerEntry {
  readonly time: number;
  readonly hash: string;
  readonly delta: FundsLedgerDelta;
}
