/**
 * TradingSigner — Account & Authorization context 发布给所有交易 context 的极小契约
 *（Published Language，Customer-Supplier；ADR-0323 §4）。
 *
 * 每 (账户, agent) 一份，由 `TradingSignerRegistry` 持有：一份 signer、一个 nonce 源、一个 ExchangeClient。
 * 下游交易 context 只拿这几件，**永不**碰 master 签名器 / agent 私钥 / nonce 源，也不自建 ExchangeClient：
 * - `exchange`   → 已装 nonceManager（本 signer 唯一单调源 `max(prev+1, now)`）、`expiresAfter`、
 *                  nonce 冲突重试的 SDK `ExchangeClient`
 * - `dispatchL1` → 同策略的 L1 直发出口（ADR-0154：SDK 未覆盖 / schema 卡住的 action）
 * - `accountAddress` → 单账户上下文不变量（主账户）
 * - `agentAddress`   → 本 signer 的签名者身份（ADR-0187：写口回执要报出签名者）
 */
import type { ExchangeClient } from "@nktkas/hyperliquid";

import type { Address, L1ActionDispatcher } from "@sigla/shared-kernel";

export interface TradingSigner {
  readonly accountAddress: Address;
  /** agent 签名者地址（同一 signer 恒定）。 */
  readonly agentAddress: Address;
  /** 已注入 nonceManager / expiresAfter / nonce 冲突重试的 SDK ExchangeClient。 */
  readonly exchange: ExchangeClient;
  /** 同策略的 L1 直发出口（ADR-0154）。 */
  readonly dispatchL1: L1ActionDispatcher;
  /** 身份租约：会话已换号 / 换 agent 后旧 signer 不再授权写。 */
  readonly isCurrent: () => boolean;
}
