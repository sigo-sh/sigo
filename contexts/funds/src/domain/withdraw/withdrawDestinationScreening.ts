/**
 * withdrawDestinationScreening —— 提现目的地址的制裁闸（纯函数；ADR-0160）。
 *
 * 数据来自 HL `/info` `preTransferCheck`（`user` = 目的地址、`source` = master），**只取 `isSanctioned`**：
 * 激活费 / `userHasSentTx` 是 HyperCore 内转语义（Core Token Send 的确认档），对提现到外链不适用。
 * 读不到结论按 `unavailable` 处理，与命中一样不可提交（fail closed）——壳据此给「稍后重试」而非「受制裁」文案。
 */
export type WithdrawDestinationScreening = "clear" | "sanctioned" | "unavailable";

/** `check` 为 `null` 表示读取失败。 */
export function screenWithdrawDestination(
  check: { readonly isSanctioned: boolean } | null,
): WithdrawDestinationScreening {
  if (check === null) return "unavailable";
  return check.isSanctioned ? "sanctioned" : "clear";
}
