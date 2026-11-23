/**
 * withdrawalProgress — 提现进度的**纯函数派生**（零 I/O、零定时器，可脱 React 单测）。
 *
 * 🔴 **进度是渲染期从「在途记录」派生出来的，不是某个 effect set 出来的状态。** 这正是
 * 「提现能做成弹窗而不是页面」那半边论证的实现依据（同 ADR-0081 决策 2 对充值的论证）：
 * 记录持久化 + 相位渲染期派生 ⇒ **关掉弹窗再打开，进度还在**，不必让用户守着一个 modal。
 *
 * **记录本身就是状态机**（不另立一份 phase 字段）：
 * | 记录 | 相位 |
 * |---|---|
 * | 无记录 | `idle` |
 * | 有记录、`txHash === null` | `signing`（申请地址 + 等用户签名） |
 * | 有 txHash、`confirmedAtMs === null` | `submitting`（等 Polygon 回执） |
 * | 已回执、桥还没走完 | `bridging`（轮询 `/status`） |
 * | 已回执、桥的腿全 COMPLETED | `completed` |
 * | 任一步抛错 / 有腿 FAILED | `failed`（可原地重试 = **重新申请地址**） |
 *
 * 两份真相（记录 / phase 字段）永远会漂，且漂的表现是「屏幕上说在签名、其实钱早走了」。
 *
 * 🔴 **完成判据 = 桥的 `/status`，提现侧它可信**——终点就是用户填的目的地。
 * 这与充值侧刻意**不信** `/status` 的结论**正好相反**（那边终点是 USDC.e，还差包装成 pUSD 那步）。
 * **别把那条搬过来**（CONTEXT.md §提现 vs 充值 的第四行）。
 *
 * ⚠️ **上链完成的权威事实是转账回执，不是余额变化**——余额只作一致性佐证。充值侧反过来（那边余额
 * 是唯一判据），因为那边没有一笔「我们自己发出去的交易」可拿回执。
 *
 * React-free（domain 层铁律）。
 */
import type { DepositLeg } from "./depositProgress";

/**
 * 提现相位。
 *
 * ⚠️ `submitting` 的完成判据是**转账回执**，不是余额下降——余额只作为一致性佐证。
 */
export type WithdrawalPhase =
  /** 没有在途提现——什么都不显示。 */
  | "idle"
  /** 正在申请提现地址 + 等用户在钱包里签名（唯一的一次签名）。 */
  | "signing"
  /** 已提交上链，等 Polygon 回执。 */
  | "submitting"
  /** 钱已离开账户、桥在换币并送往目标链。 */
  | "bridging"
  /** 到目的地了。 */
  | "completed"
  /** 任一步失败——明确告知 + 原地重试。 */
  | "failed";

export interface WithdrawalProgressInput {
  /** 在途记录（`undefined` = 没有在途提现）。 */
  readonly record:
    { readonly txHash: string | null; readonly confirmedAtMs: number | null } | undefined;
  /** 最近一次提交动作的错误；有值即 `failed`。 */
  readonly error: Error | null;
  /**
   * 桥的腿（`GET /status/{提现地址}`）。`undefined` = 还没问到 ⇒ 回执之后先算 `bridging`
   * （**不算完成**：钱确实离开了账户，但还没到目的地）。
   */
  readonly legs: readonly DepositLeg[] | undefined;
}

const TERMINAL: ReadonlySet<DepositLeg["status"]> = new Set<DepositLeg["status"]>([
  "COMPLETED",
  "FAILED",
]);

export function deriveWithdrawalPhase({
  record,
  error,
  legs,
}: WithdrawalProgressInput): WithdrawalPhase {
  if (error !== null) return "failed";
  if (record === undefined) return "idle";
  if (record.txHash === null) return "signing";
  // 上链完成的权威事实是**回执**，不是余额变化。
  if (record.confirmedAtMs === null) return "submitting";

  // 钱已离开账户 ⇒ 剩下的由桥说了算。
  if (legs === undefined || legs.length === 0) return "bridging";
  // 桥报了失败：**钱已经出去了**，这与「签名前失败」完全不是一回事 —— UI 必须分开说
  // （那边是「什么都没发生」，这边是「钱在路上出了问题，这是你的 txHash」）。
  if (legs.some((leg) => leg.status === "FAILED")) return "failed";
  if (legs.some((leg) => !TERMINAL.has(leg.status))) return "bridging";
  return "completed";
}
