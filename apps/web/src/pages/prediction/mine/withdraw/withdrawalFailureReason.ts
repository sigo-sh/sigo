import { classifyWalletError } from "@sigla/account/shell";

/**
 * classifyWithdrawalFailure — 把 viem / relayer 抛出的原始报错收敛成少数「能说人话」的类目。
 *
 * 🔴 原始 `error.message` 是**给开发者的**（真实撞到过：`"An unknown RPC error occurred.
 * Details: Wallet timeout Version: viem@2.51.3"`），绝不该直接灌进 UI 给用户看。
 * 这里只做归类，具体文案在渲染层按类目选 `<Trans>`（i18n 留在组件）。纯函数，可单测。
 */
export type WithdrawalFailureReason =
  /** 用户在钱包里拒签——最常见的一支。 */
  | "rejected"
  /** 钱包 / RPC 超时未响应。 */
  | "timeout"
  /** 认不出的失败——只给「什么都没发生」，不暴露原始串。 */
  | "unknown";

export function classifyWithdrawalFailure(error: Error | null): WithdrawalFailureReason {
  if (error === null) return "unknown";
  if (classifyWalletError(error) === "userRejected") return "rejected";
  const msg = error.message.toLowerCase();
  if (msg.includes("timeout") || msg.includes("timed out")) return "timeout";
  return "unknown";
}
