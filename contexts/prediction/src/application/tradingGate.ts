/**
 * tradingGate — 「这个用户能不能在 Polymarket 下单，不能的话缺哪几步」的**纯判别**。
 *
 * 复用 `@sigla/account` 的 5 态词汇 `TradingGateKind`（ADR-0067 决策 2：恰好装得下，不新造），
 * 但 step 枚举 **prediction 私有**（account 的连签核泛型 over step，不 import 任何 venue 的枚举）。
 *
 * 🔴 **门只有两步——判据是「状态存活多久」，不是「官网画了几步」**（ADR-0067 决策 1）：
 *   Deploy / Approve 都是**链上账户状态**（一次性、永久、跨会话、可查）⇒ 进门；
 *   官网那步 "Enable Trading"（L2 API creds）是**会话状态**（内存、冷启动即失）⇒ 不进门，
 *   沉进提交路径惰性 derive（票 05）。画进清单 = 做完之后下次打开还亮着。
 *
 * 🔴 **`WrongRole` 恒不产生**：那是 HL 多钱包「index 0 当 agent」的病（ADR-0045），Polymarket 侧
 * 账户模型没有 agent-wallet 这一层——signer 即 owner，不存在选错角色的可能。故本模块永不 emit 它。
 *
 * React-free（domain 层铁律）。零 mock 可测。
 */
import type { TradingGateKind } from "@sigla/account";

import type { PredictionAccount } from "../domain/entities/PredictionAccount";

/**
 * prediction 私有的 setup 步骤。**两步、不是三步**（见文件头 / ADR-0067 决策 1）。
 * - `deploy`：relayer 部署 deposit wallet（链上、永久）；
 * - `approve`：交易授权批（链上、永久）。
 */
export type PredictionSetupStep = "deploy" | "approve";

/**
 * setup 两步的**规范顺序**（deploy 必须先于 approve：授权批要打在已部署的 deposit wallet 上）。
 *
 * 缺口序列（`deriveSetupSteps`）是它的子序列；壳的 setup 清单则**恒渲染全集**、把不在缺口里的渲染成
 * 已完成——「你已经完成 1/2」比甩一个孤零零的单步清楚（ADR-0067 Addendum 决策 3）。
 */
export const PREDICTION_SETUP_STEPS: readonly PredictionSetupStep[] = ["deploy", "approve"];

/** setup 两步各自的链上事实（`deriveSetupSteps` 只需这两个 bool，不需 active）。 */
export interface SetupFacts {
  /**
   * 该 deposit wallet 是否已部署——**relayer `/deployed?type=WALLET` 的真相**，不是链上 bytecode。
   * relayer registry 是 CLOB 接不接单的依据；bytecode 存在 ≠ registry 认得（ADR-0067 决策 5）。
   */
  readonly deployed: boolean;
  /**
   * 是否还缺交易授权（链上 diff，票 03 的 SDK 边界给）。
   * ⚠️ 解析这个事实需要 SecureClient（一次 L1 签名）——它**不是读身份侧**，故门在 deploy 已就绪前
   * 无须知道它（未部署时门恒为 `NeedsEnableTrading`，approve 缺不缺都不改变结论）。
   */
  readonly approvalsMissing: boolean;
}

/** 门状态解析所需的全部事实（两步事实 + active；由 application 层取好后喂进来，本函数不碰 I/O）。 */
export interface TradingGateFacts extends SetupFacts {
  /**
   * 活跃账户（充值/下单的那个 deposit wallet）。`null` = 候选集里没有 deposit wallet
   * （构造正确时不发生）——门表现为 `NotReady`，不给用户一个点不通的按钮。
   */
  readonly active: PredictionAccount | null;
}

/**
 * 派生缺失的 setup 步骤序列（喂给 `runApprovalSequence`）。
 * 两步都就绪 → `[]`（连签直接成功、连签名都不弹——「已在官网设置过的用户」免费兑现，ADR-0067 决策 4）。
 */
export function deriveSetupSteps(facts: SetupFacts): readonly PredictionSetupStep[] {
  const steps: PredictionSetupStep[] = [];
  if (!facts.deployed) steps.push("deploy");
  if (facts.approvalsMissing) steps.push("approve");
  return steps;
}

/**
 * 把三个事实折成 5 态门。
 *
 * - `active === null` → `NotReady`（没有可 setup 的目标，别显 Enable Trading 按钮）。
 * - 未部署 **或** 缺授权 → `NeedsEnableTrading`（有缺口要补）。
 * - 两步齐全 → `Ready`。
 *
 * `Resolving`（查询在途）与「未连钱包」由 headless hook 据查询态映射，不进本纯函数。
 * `WrongRole` 恒不产生（见文件头）。
 */
export function deriveTradingGate(facts: TradingGateFacts): TradingGateKind {
  if (facts.active === null) return "NotReady";
  if (deriveSetupSteps(facts).length > 0) return "NeedsEnableTrading";
  return "Ready";
}
