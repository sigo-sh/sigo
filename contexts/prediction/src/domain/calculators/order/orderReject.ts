/**
 * orderReject —— CLOB 拒单原文 → **可判定的拒绝语义**（纯函数，React-free，判官 = 实测回执）。
 *
 * 为什么要一个 domain 函数而不是壳里一行正则：认得 Polymarket 的拒单措辞是**协议知识**，跟
 * tick size / 价格区间同级，不该以正则形态躺在 JSX 里没人测。
 *
 * 🔴 **只建这一个函数，不建 perps 那套 `{code, params}` 描述符管线**：perps 的分类器值回票价是因为
 * HL 有一整套团队反复撞过的 reject 词汇表；Polymarket 这边我们**只观测到一条**。为一个 case 建管线
 * = 为单次调用做抽象（YAGNI）。见到第二、第三条 reject 再谈升级。
 *
 * ⚠️ **服务端把「余额不足」和「授权没同步」写在同一条消息里**——实测原文（2026-07，mainnet）：
 *
 *     not enough balance / allowance: the balance is not enough -> balance: 7439620, order amount: 10250000
 *
 * 那个 `/` 不是笔误，是它真的分不清（或不愿分）。所以**服务端原文本身永远只能定位到「二者之一」**，
 * 真正的消歧要靠我们手里的第二个信源：链上 pUSD 余额（`usePusdBalance` 走 `balanceOf`，是链上真相、
 * 不是 CLOB 的 `/balance-allowance` 缓存）。二者交叉才得出确定结论 ⇒ 本函数收余额与成本，出四态。
 *
 * 🔴 **余额未知时不许猜**：读失败 / 加载中 ⇒ 回 `balanceOrApproval` 保留模糊，**不许默认成
 * `approvalNotSynced`**。凭「我不知道」去断言一个具体原因，跟这次要修掉的那句对冲文案是同一种病。
 */
import type BigNumber from "bignumber.js";

/**
 * 拒单语义。
 * - `insufficientBalance` —— 确定是钱不够（服务端说余额/授权 **且** 链上余额确实 < 成本）。
 * - `approvalNotSynced` —— 确定不是钱不够（链上余额够）⇒ 落在授权 / CLOB 缓存没同步那一支。
 * - `balanceOrApproval` —— 服务端说了，但我们没有余额可交叉 ⇒ 如实保留模糊。
 * - `unknown` —— 不是这一类拒绝（或没有原文）。
 */
export type PredictionRejectKind =
  "insufficientBalance" | "approvalNotSynced" | "balanceOrApproval" | "unknown";

export interface ClassifyPredictionRejectInput {
  /** CLOB 回执里的失败原文；`null` = 没拿到原文。 */
  readonly raw: string | null;
  /** 链上 pUSD 余额；`null` = 未知（加载中 / 读失败）——**不是 0**。 */
  readonly availableBalance: BigNumber | null;
  /** 这一单要花的钱（票据 Total）。 */
  readonly cost: BigNumber;
}

/** 服务端把两种原因合写在一条消息里，故一条正则覆盖两者，消歧交给余额。 */
const BALANCE_OR_ALLOWANCE = /balance|allowance/i;

export function classifyPredictionReject(
  input: ClassifyPredictionRejectInput,
): PredictionRejectKind {
  const { raw, availableBalance, cost } = input;
  if (raw === null || !BALANCE_OR_ALLOWANCE.test(raw)) return "unknown";
  if (availableBalance === null) return "balanceOrApproval";
  return availableBalance.isLessThan(cost) ? "insufficientBalance" : "approvalNotSynced";
}
