/**
 * PolymarketChainReader — 账户解析所需的**链上只读**能力（port）。
 *
 * 定义在 application 而非 infrastructure：这是**应用层声明的依赖契约**，由 infrastructure 实现、
 * 由 `PredictionRuntimeDeps` 注入（ADR-0066 决策 3 / PRD 决策 5 —— 复用既有 seam，新 seam 数 = 0）。
 * 集成测替入 fake 实现即可脱链。
 *
 * ⚠️ **只读、零签名**（ADR-0013 读身份侧）：走公共 RPC，**绝不碰钱包 provider**——照 `contexts/funds`
 * 的读写分离。充值全程不需要用户签任何名（B 档 $2.2 真钱实测坐实，findings §9.4）。
 *
 * React-free（application 层铁律）。
 */
import type { Address } from "@sigla/shared-kernel";

export interface PolymarketChainReader {
  /**
   * 各地址链上是否已有代码（批量——一次解析要问 5 个地址，别打 5 个来回）。
   * 返回顺序与入参一一对应。
   *
   * ⚠️ 「已部署」**不代表有钱**，「未部署」**也不代表没钱**（findings §9.4）——两个独立事实。
   */
  areDeployed(addresses: readonly Address[]): Promise<readonly boolean[]>;
  /**
   * 各地址的 pUSD 余额，**链上原始整数单位**（6 位定点，归一在 `PredictionAccount` 里做）。
   * 返回顺序与入参一一对应。
   *
   * 🔴 **是 pUSD 不是 USDC**：拿 USDC 去量以 pUSD 计价的账户恒得 0——ADR-0065 正因此误判、砍掉了
   * Cash 卡（findings §3.3）。
   */
  readPusdBalances(addresses: readonly Address[]): Promise<readonly bigint[]>;
  /**
   * 该 deposit wallet 的**交易授权是否还有缺口**（`true` = 缺，需要跑 Enable Trading 的 approve 步）。
   *
   * 🔴 **零签名**：授权就是 ERC-20 `allowance` 与 ERC-1155 `isApprovedForAll`，**公开链上状态、谁都能读**。
   * ADR-0067 原判「Polymarket 没有零签名查授权的 API」只对 **SDK** 成立（它只给 `setupTradingApprovals`
   * 这个要 SecureClient 的执行口），对**协议**不成立——门因此不必再乐观。见 ADR-0067 Addendum 2。
   */
  hasMissingTradingApprovals(wallet: Address): Promise<boolean>;
}
