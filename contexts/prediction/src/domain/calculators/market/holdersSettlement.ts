/**
 * holdersSettlement — Top Holders 面的**结算判别式**（ADR-0065 A-20.5 · PRD R-E5）。
 *
 * 存在的理由不是审美是**标题不实**：上游对已裁决 market **从不 404**，返一份**随时间衰减的快照**
 * ——赢家 redeem 后余额跌破门槛被服务端滤掉，输家 token 一文不值无人销毁、**永久留榜**（实测同一
 * market `[20,20]` → 30min `[6,20]` → 7 天后只剩 1 组）。榜挂着 `<label> holders`，内容却几乎全是
 * 没赎回的输家 ⇒ 加注解（**不是删数据**：衰减快照本身是真数据）。
 *
 * 🔴 **签名里不许出现 `window` / `bookEnded`**——同一页两个「结束」判据**刻意不统一**，靠类型钉住：
 * - 侧栏结束卡取**窗口事实**（`projectUpDownLifecycle`）：要**快**，跟官网同款时序（窗口一结束就出结果）。
 * - 本面取通用版**只认 Gamma `closed`**：要**准**。因为**赎回的前提是链上裁决**——实测「刚结束、
 *   `closed=false`」那一档榜仍是满的 `[20,20]`，用早约 4 分钟那个判据会在零人赎回时印出「赢家赎回后
 *   会消失」这句**当下为假**的话。
 *
 * 两个投影长得太像，后人一定想统一；这里收 `MarketLifecycleInput` 而不是 `UpDownLifecycleInput`，
 * 就是那道编译期护栏。
 */
import { projectMarketLifecycle, type MarketLifecycleInput } from "./marketLifecycle";

/**
 * 榜单该按哪种口径渲：
 * - `live`    还没裁决 ⇒ 榜是当下持仓的实况，不加任何注解。
 * - `settled` 已裁决 ⇒ 面板级注解 + 赢家列头 ✓ + 空列换「未赎回」口径。
 *   `winnerTokenId` 为 `null` = 判不出（平局 / 50-50 裁决）⇒ **两列都不打 ✓**，不猜。
 */
export type HoldersSettlement =
  { readonly kind: "live" } | { readonly kind: "settled"; readonly winnerTokenId: string | null };

/**
 * 结算态 = **通用生命周期再窄化**（赢家规则复用不复制，单一真相源）。
 *
 * 入参取 `MarketLifecycleInput { isResolved, sides }` 而**不是** `(row)`：`UpDownDetailView` 是散字段、
 * 没有 `DetailOutcomeRow`，收 row 在 updown 面落不了地。两个详情页**都已经在算两侧票据数据** ⇒
 * 零新请求零新管线。
 */
export function projectHoldersSettlement(input: MarketLifecycleInput): HoldersSettlement {
  const lifecycle = projectMarketLifecycle(input);
  if (lifecycle.phase !== "resolved") return { kind: "live" };
  return { kind: "settled", winnerTokenId: lifecycle.winner?.tokenId ?? null };
}
