/**
 * 入账目的地（funds CONTEXT.md「入账目的地」；ADR-0155 决策 7、ADR-0158 决策 6）：Deposit 落进哪类
 * HyperCore 余额，由账户模式 + route 派生，路线标签不得写死「Perp account」。
 *
 * HL 账户抽象模式：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/account-abstraction-modes
 * - Unified Account / Portfolio Margin：统一余额口径，入账进统一后的交易余额，按模式名称呼。
 * - 其余（manual / legacy 读态）：分离余额。Arbitrum 路线入账进 Perps（CCTP hookData dex 0 / Legacy bridge），
 *   HyperEVM 路线进 Spot（`CoreDepositWallet.deposit` 的 `destinationDex` = spot）。
 */
import type { AccountAbstractionMode } from "@sigla/account";
import { isUnifiedBalanceMode } from "@sigla/account/server";

import type { DepositFlowRouteId } from "./DepositFlow";

export type CreditDestination = "perps" | "spot" | "unified" | "portfolioMargin";

/** 账户模式未读到（`undefined`）时返回 `null`，由壳显示中性写法，不猜。 */
export function creditDestinationFor(
  mode: AccountAbstractionMode | undefined,
  routeId: DepositFlowRouteId,
): CreditDestination | null {
  if (mode === undefined) return null;
  if (!isUnifiedBalanceMode(mode)) return routeId === "hyperevm" ? "spot" : "perps";
  return mode === "portfolioMargin" ? "portfolioMargin" : "unified";
}
