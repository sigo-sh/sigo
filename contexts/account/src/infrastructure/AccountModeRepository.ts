import {
  createExchangeClient,
  createInfoClient,
  type Address,
  type NetworkConfig,
} from "@sigla/shared-kernel";

import type { SessionWallet } from "../application/authPorts";
import { createWalletSigner } from "../application/walletSigner";
import {
  userAbstractionTargetFor,
  type AccountAbstractionMode,
  type AccountType,
  type UserAbstractionTarget,
} from "../domain/accountAbstraction";
import {
  AccountTypeSwitchRejectedError,
  classifyAccountTypeSwitchReject,
} from "../domain/accountTypeSwitch";

export interface AccountModeInfo {
  userAbstraction(args: { user: Address }): Promise<AccountAbstractionMode>;
}

export interface AccountModeExchange {
  userSetAbstraction(args: { user: Address; abstraction: UserAbstractionTarget }): Promise<unknown>;
}

export interface AccountModeRepositoryDeps {
  readonly createInfo: () => AccountModeInfo;
  readonly createExchange: (wallet: SessionWallet, nextNonce: () => number) => AccountModeExchange;
}

/** Account Type 的 HL ACL：读取原始模式，并以 master wallet 提交 user-signed 切换。 */
export class AccountModeRepository {
  private readonly createInfo: AccountModeRepositoryDeps["createInfo"];
  private readonly createExchange: AccountModeRepositoryDeps["createExchange"];

  constructor(deps: AccountModeRepositoryDeps) {
    this.createInfo = deps.createInfo;
    this.createExchange = deps.createExchange;
  }

  getMode(user: Address): Promise<AccountAbstractionMode> {
    return this.createInfo().userAbstraction({ user });
  }

  async changeType(
    wallet: SessionWallet,
    nextNonce: () => number,
    accountType: AccountType,
  ): Promise<void> {
    try {
      await this.createExchange(wallet, nextNonce).userSetAbstraction({
        user: wallet.address,
        abstraction: userAbstractionTargetFor(accountType),
      });
    } catch (error) {
      // 自检到提交之间的竞态仍会被 L1 拒：HL 原文在 ACL 归类，壳只认结构化 kind。
      const kind =
        error instanceof Error ? classifyAccountTypeSwitchReject(error.message) : undefined;
      if (kind === undefined) throw error;
      throw new AccountTypeSwitchRejectedError(kind, { cause: error });
    }
  }
}

export function createAccountModeRepository(network: NetworkConfig): AccountModeRepository {
  return new AccountModeRepository({
    // NetworkConfig 可在运行时切网；每次操作现建 client，避免单例 transport 钉在旧 endpoint。
    createInfo: () => createInfoClient(network),
    createExchange: (wallet, nextNonce) =>
      createExchangeClient(network, {
        wallet: createWalletSigner(wallet, network),
        nonceManager: nextNonce,
      }),
  });
}
