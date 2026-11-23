/**
 * polymarketSetup — Enable Trading 门的**执行**：deploy + approve，经 beta `@polymarket/client`。
 *
 * 会话的构造与注入在 `polymarketWalletSession.ts`（一个 client、两种写能力）；本文件只装
 * 「一步 setup 该做什么」这一件事，形状 = 纯函数 over 一个已建好的 `SecureClient`。
 *
 * beta 包的关押规则见同目录 `secureClient.ts` 文件头（ADR-0067 决策 3 风险分层，目录名由 ADR-0082
 * **部分** supersede）。
 *
 * React-free（infrastructure 层铁律）。
 */
import type { SecureClient } from "@polymarket/client";

import type { PredictionSetupStep } from "../../application/tradingGate";

/**
 * 跑一步 setup。抛错即中止（`runApprovalSequence` 语义）、可重试续跑。
 * step 枚举 **prediction 私有**（`@sigla/account` 的连签核泛型 over step，不认识它）。
 *
 * - `deploy` = 空操作：部署已由 `buildSecureClient` 的 `createSecureClient` **内联完成**
 *   （含 poll `STATE_CONFIRMED`，ADR-0067 决策 5 硬规则 1 由 SDK 兑现）。
 * - `approve` = `setupTradingApprovals()`（链上 diff、只补缺、一个不缺连签名都不弹）。
 */
export async function runSetupStep(client: SecureClient, step: PredictionSetupStep): Promise<void> {
  if (step === "deploy") return;
  // approve：SDK 全集 diff + gasless 批（不自建子集，ADR-0067 决策 4）。
  // 🔴 **只做授权，不做 CLOB 缓存同步**（ADR-0067 Addendum 2）：缓存同步是**下单前置条件**、
  // 不是授权的一部分，把它塞在这里会让一次缓存失败伪装成「授权失败」——真出过这个事故
  // （beta SDK 的 `AssetType` 是幽灵导出，d.ts 承诺、js 摇掉了 ⇒ 运行时 TypeError，
  // 而授权其实早批成功了）。它已搬到订单路径用 stable SDK 做。
  await client.setupTradingApprovals();
}
