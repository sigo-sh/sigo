/**
 * depositProgress — 充值进度的**纯函数派生**（零 I/O、零定时器，可脱 React 单测）。
 *
 * 🔴 **本模块存在的唯一理由：`/status` 的 COMPLETED **不等于** pUSD 到账。**
 *
 * B 档 $2.2 真钱实测（findings §9.5，2026-07-17 复验仍然如此）——两条腿的 `toTokenAddress`
 * **都是 USDC.e（`0x2791Bca1…`），不是 pUSD（`0xC011a7…`）**：
 * ```
 * {"fromChainId":"42161", …, "toTokenAddress":"0x2791Bca1…(USDC.e)","status":"COMPLETED"}
 * {"fromChainId":"137",   …, "toTokenAddress":"0x2791Bca1…(USDC.e)","status":"COMPLETED"}
 * ```
 * ⇒ **`/status` 只报「桥的腿」，终点是 Polygon 上的 USDC.e；Collateral Onramp 把 USDC.e 包成 pUSD
 * 那一步不在 `/status` 里**（虽然它确实发生了——余额是 pUSD 2.2）。
 *
 * ⇒ **强制要求**：`credited` 的判据 = **链上 pUSD 余额变化**；`/status` **仅作过程展示**
 * （进度 / 失败告警），**不得作为完成判据**。只靠 `/status` 判定 ⇒ **会在包装步失败时误报成功**。
 *
 * 这与 `contexts/funds` 早先的 equity 基线到账判据（注入 equity 读模型、credited 渲染时派生）是同一形状，
 * 但理由更硬：**那边是口径问题，这边是两个系统之间的真实缝隙。**（funds 那条已按 ADR-0155 改判 HL
 * 账本条目。）
 *
 * React-free（domain 层铁律）。
 */
import type BigNumber from "bignumber.js";

/** 官方状态机（findings §4.6）：前四个是过程态，后两个是终态。 */
export type DepositLegStatus =
  "DEPOSIT_DETECTED" | "PROCESSING" | "ORIGIN_TX_CONFIRMED" | "SUBMITTED" | "COMPLETED" | "FAILED";

/** `/status` 的一条「桥的腿」。⚠️ 它的终点是 **USDC.e**，不是 pUSD（见文件头）。 */
export interface DepositLeg {
  readonly status: DepositLegStatus;
  readonly createdTimeMs: number;
  readonly txHash: string | null;
}

/**
 * 充值进度对外的相位。
 *
 * ⚠️ **`bridged` 不是「完成」**：它表示桥的腿走完了、但 pUSD 还没出现在账户上——可能是包装步在途
 * （实测两条腿相隔 19.4 秒，包装几乎紧随其后），也可能是**包装失败**。把它渲成「完成」正是本模块
 * 要防的那个误报。
 */
export type DepositPhase =
  /** 没有本次充值的在途/新腿——什么都不显示。 */
  | "idle"
  /** 桥正在搬（有非终态的腿）。 */
  | "bridging"
  /** 桥的腿全部 COMPLETED，但 pUSD 还没到账（包装步在途或失败）。**不是完成态。** */
  | "bridged"
  /** 🔴 **唯一的完成判据**：链上 pUSD 余额已超过基线。 */
  | "credited"
  /** 有腿 FAILED 且 pUSD 未到账。 */
  | "failed";

export interface DepositProgressInput {
  /** `/status` 返回的腿；**只应包含本次充值的**（旧腿由调用方按 `sinceMs` 滤掉，见 `recentLegs`）。 */
  readonly legs: readonly DepositLeg[];
  /** 当前链上 pUSD 余额（human 单位）；`undefined` = 还没读到。 */
  readonly pusdBalance: BigNumber | undefined;
  /** 本次充值开始前的 pUSD 余额基线；`undefined` = 未武装（不判定到账）。 */
  readonly baselinePusd: BigNumber | undefined;
}

export interface DepositProgress {
  readonly phase: DepositPhase;
  /** 最新的一条腿（供 UI 显示进度 / txHash）；null = 无腿。 */
  readonly latestLeg: DepositLeg | null;
}

const TERMINAL: ReadonlySet<DepositLegStatus> = new Set<DepositLegStatus>(["COMPLETED", "FAILED"]);

/**
 * 🔴 **`/status` 返回该 bridge 地址的\*\*全部历史\*\*转账，不只是在途的那笔**（实测：B 档几天前那笔
 * 至今仍在响应里）。⇒ **必须按时刻过滤**，否则一个有历史的地址会被永久判成「刚充过值」。
 */
export function recentLegs(legs: readonly DepositLeg[], sinceMs: number): readonly DepositLeg[] {
  return legs.filter((leg) => leg.createdTimeMs >= sinceMs);
}

/** 余额是否已超过基线（**严格大于**：基线已含充值前的余额）。 */
function isCredited(
  pusdBalance: BigNumber | undefined,
  baselinePusd: BigNumber | undefined,
): boolean {
  if (pusdBalance === undefined || baselinePusd === undefined) return false;
  return pusdBalance.isGreaterThan(baselinePusd);
}

/**
 * 把「桥的腿 + 链上余额」派生成单一相位。
 *
 * **判定顺序是本模块的全部要点**：
 * 1. **余额涨了 → `credited`，压倒一切**——余额是权威。哪怕 `/status` 还在 PROCESSING、哪怕某条腿
 *    报了 FAILED（多腿场景下一条失败一条成功），钱**真的能用了**这件事只有余额说了算。
 * 2. 有腿 FAILED → `failed`（且余额没涨）——明确告知，不让用户无限等待。
 * 3. 有非终态腿 → `bridging`。
 * 4. 有腿且全终态 COMPLETED、但余额没涨 → **`bridged`（不是完成！）**——包装步在途或失败。
 * 5. 无腿 → `idle`。
 */
export function deriveDepositProgress(input: DepositProgressInput): DepositProgress {
  const { legs, pusdBalance, baselinePusd } = input;
  // 最新腿 = createdTimeMs 最大者（响应里的顺序不保证，实测两次返回的顺序就不同）。
  const latestLeg =
    legs.length === 0
      ? null
      : legs.reduce((newest, leg) => (leg.createdTimeMs > newest.createdTimeMs ? leg : newest));

  if (isCredited(pusdBalance, baselinePusd)) return { phase: "credited", latestLeg };
  if (legs.some((leg) => leg.status === "FAILED")) return { phase: "failed", latestLeg };
  if (legs.some((leg) => !TERMINAL.has(leg.status))) return { phase: "bridging", latestLeg };
  if (legs.length > 0) return { phase: "bridged", latestLeg };
  return { phase: "idle", latestLeg };
}
