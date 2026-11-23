/**
 * Staking 写路径的 `/exchange` ACL —— **master 钱包 user-signed EIP-712**(ADR-0107 D2)。
 *
 * `cDeposit` / `cWithdraw` / `tokenDelegate` 三个 action 在 HL 协议上就由 master 钱包签,
 * **不经 agent wallet、不注入 builder fee**;因此本路径与「Enable Trading」授权门无关。
 * signer 与 funds 共用 account 的 `createUncheckedWalletSigner`(同为 user-signed 家族,
 * 不做合约钱包校验的历史分叉收在那一处);nonce 由调用方注入 master 会话的单调源。
 */
import type { SessionWallet } from "@sigla/account";
import { createUncheckedWalletSigner } from "@sigla/account/server";
import {
  createExchangeClient,
  dispatchUserSignedWrite,
  type NetworkConfig,
} from "@sigla/shared-kernel";

import type { StakingTransferIntent, TokenDelegateIntent } from "../domain/Staking";
import { stakingLinkAction, type StakingLinkIntent } from "../domain/stakingLink";
import { stakingWei } from "../domain/stakingWei";

/** master wallet 发起质押 user-signed action 所需的结构性能力。 */
export type StakingActionWallet = SessionWallet;

/** 质押写路径消费的 Exchange client 最小接口(`wei` = HYPE × 1e8 整数)。 */
export interface StakingExchange {
  cDeposit(params: { wei: number }): Promise<unknown>;
  cWithdraw(params: { wei: number }): Promise<unknown>;
  tokenDelegate(params: {
    validator: string;
    wei: number;
    isUndelegate: boolean;
  }): Promise<unknown>;
  /**
   * Staking Link(`HyperliquidTransaction:LinkStakingUser`,ADR-0164)。`user` = 对端地址;
   * trading 方发起 `isFinalize: false`,staking 方确认 `isFinalize: true`。
   * 🔒 刻意**不**暴露 `stakingLinkDisableTradingUser`——那条会锁死 trading 账户资金一年后转给
   * staking 方,Sigla 不提供(ADR-0164)。
   */
  linkStakingUser(params: { user: `0x${string}`; isFinalize: boolean }): Promise<unknown>;
}

export function createStakingExchange(
  network: NetworkConfig,
  wallet: StakingActionWallet,
  nonceManager: () => number,
): StakingExchange {
  return createExchangeClient(network, {
    wallet: createUncheckedWalletSigner(wallet, network),
    nonceManager,
  });
}

/** spot ↔ staking 余额互转:`toStaking` true = `cDeposit`,false = `cWithdraw`(进 7 天队列)。 */
export async function executeStakingTransfer(
  exchange: StakingExchange,
  intent: StakingTransferIntent,
): Promise<unknown> {
  const wei = stakingWei(intent.hype);
  // 超时 / 断线 = 结果未知：经 dispatchUserSignedWrite 标三档，壳据此禁一键重发（SIGLA-1398 包 A）。
  return dispatchUserSignedWrite(() =>
    intent.toStaking ? exchange.cDeposit({ wei }) : exchange.cWithdraw({ wei }),
  );
}

/** 委托 / 解委托。validator 地址按 HL 惯例小写提交。 */
export async function executeTokenDelegate(
  exchange: StakingExchange,
  intent: TokenDelegateIntent,
): Promise<unknown> {
  return dispatchUserSignedWrite(() =>
    exchange.tokenDelegate({
      validator: intent.validator.toLowerCase(),
      wei: stakingWei(intent.hype),
      isUndelegate: intent.isUndelegate,
    }),
  );
}

/** Staking Link 两步之一:按签名方角色发起(trading)或确认(staking)。 */
export async function executeStakingLink(
  exchange: StakingExchange,
  intent: StakingLinkIntent,
): Promise<unknown> {
  const { user, isFinalize } = stakingLinkAction(intent);
  return dispatchUserSignedWrite(() => exchange.linkStakingUser({ user, isFinalize }));
}
