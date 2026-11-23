// 到账桥入（SIGLA-1484）——静默签名钱包（本地钱包）「显收款地址 → 到账提示 → 一次确认桥入」的状态派生。
//
// 取代 funds `useEmbeddedAutoDeposit` 的「余额齐即 effect 自动发桥」：master 签名一律过确认面 + user presence
// （ADR-0177 决策 4），自动发桥只会在用户没看着的时候突然弹确认面。改为到账后亮「存入」，用户点按才发，
// 金库 master 的原生确认面 + 原子批签覆盖整批（SIGLA-1504）。余额就绪度（最低额 / gas 门槛）由 funds 的
// `depositArrivalReadiness` 判，本模块只把它与桥 mutation 状态排成相位。
import type { DepositArrivalReadiness } from "@sigla/funds";

/**
 * - `loading`    余额 / 报价未就绪
 * - `need-funds` USDC 不足最小充值额（地址块本身即引导）
 * - `need-gas`   USDC 够、ETH 不够付 gas
 * - `ready`      余额齐备，等用户点「存入」
 * - `bridging`   已点，确认面 / 签名 / 广播中
 * - `submitted`  桥 tx 已上链（到账检测归 Deposit Flow）
 * - `error`      签名 / 发送失败（用户取消不算，回到 `ready`）
 */
export type ArrivalBridgePhase =
  "loading" | "need-funds" | "need-gas" | "ready" | "bridging" | "submitted" | "error";

export type ArrivalBridgeStatus = "idle" | "pending" | "success" | "error";

export interface ArrivalBridgeInput {
  /** 收款钱包余额就绪度（USDC 最低额 / ETH gas，判据在 funds）。 */
  readonly readiness: DepositArrivalReadiness;
  readonly bridgeStatus: ArrivalBridgeStatus;
}

/** 桥 mutation 状态优先于余额：发出后 USDC 离开钱包、余额回落，不能误判回 need-funds。 */
export function arrivalBridgePhase(input: ArrivalBridgeInput): ArrivalBridgePhase {
  const { readiness, bridgeStatus } = input;
  if (bridgeStatus === "error") return "error";
  if (bridgeStatus === "success") return "submitted";
  if (bridgeStatus === "pending") return "bridging";
  return readiness;
}
