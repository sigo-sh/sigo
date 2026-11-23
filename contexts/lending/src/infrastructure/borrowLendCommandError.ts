/**
 * `borrowLend` 拒单原文（不在官方文档，testnet 实测见 `docs/spikes/earn-borrow-lend/FINDINGS.md`）的分类。
 * 壳据此映射本地化文案；`other` 透出 HL 原文。
 */
export type BorrowLendRejectReason =
  | "tooManyOperations"
  | "insufficientCollateral"
  | "insufficientBalance"
  | "invalidDecimals"
  | "belowMinimumPosition"
  | "other";

export function classifyBorrowLendReject(message: string): BorrowLendRejectReason {
  if (message.includes("Too many operations")) return "tooManyOperations";
  if (message.includes("Insufficient collateral for operation")) return "insufficientCollateral";
  if (message.includes("Insufficient balance or limits exceeded")) return "insufficientBalance";
  if (message.includes("Invalid number of decimals")) return "invalidDecimals";
  // 操作后该 token 的供给 / 借款须为 0 或 ≥ $1（SIGLA-1004 实测：残债 0.5 被拒，单笔 0.5 可还可借）
  if (message.includes("Minimum amount supplied is $1")) return "belowMinimumPosition";
  return "other";
}
