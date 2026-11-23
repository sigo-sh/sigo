// 签名策略档（ADR-0177 决策 3）。档内放行规则住原生 Rust 核心、JS 不可扩展；
// 本 context 只命名档位，不知道哪个协议的哪类签名落在哪一档。

/** `confirmed` = 每签 user presence + 原生确认面；`silent` = 静默签；`evmTransaction` = 确认档 + 交易白名单。 */
export type SigningTier = "confirmed" | "silent" | "evmTransaction";
