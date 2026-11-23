/**
 * 金库生命周期：新建 / 导入 / 派生 / 从云备份恢复 / 删除钱包 / 重置。
 * 过闸、在途与入列之后的切换仍走协作上下文和切换阶段，不在这里再写一套。
 */
import { normalizeAddress, type Address } from "@sigla/shared-kernel";
import type { LocalWallet, SecretInputHandle } from "@sigla/wallet";
import { isBackedUp } from "@sigla/wallet/server";

import type { AccountSource } from "../../domain/saved-accounts/accountSource";
import {
  SAVED_ACCOUNT_LIMIT,
  visibleSavedAccounts,
  type SavedAccount,
} from "../../domain/saved-accounts/savedAccount";
import { IDLE, type AccountSwitchContext } from "./accountSwitchContext";
import {
  AccountSwitchError,
  type AccountSwitcherDeps,
  type AccountSwitchGateOptions,
  type AccountSwitchOutcome,
  type CreateLocalWalletOutcome,
  type DeleteLocalWalletOutcome,
  type DeriveLocalAccountOutcome,
  type ImportLocalWalletOutcome,
  type RestoreFromCloudOutcome,
} from "./accountSwitcherTypes";

interface AccountSwitchVaultBridge {
  readonly enterExisting: (
    address: Address,
    options: AccountSwitchGateOptions,
  ) => Promise<AccountSwitchOutcome>;
  readonly removeAccounts: (
    addresses: readonly Address[],
    options: AccountSwitchGateOptions,
    flags?: { readonly gated?: boolean },
  ) => Promise<void>;
}

export function createAccountSwitchVault(
  ctx: AccountSwitchContext,
  bridge: AccountSwitchVaultBridge,
) {
  const { enterExisting, removeAccounts } = bridge;

  /** 本地钱包命令的共同入口：壳接了金库、没有别的切换 / 添加在途、过闸（只裁决）、已保存账户未满。 */
  function localPrecheck(
    options: AccountSwitchGateOptions,
  ): NonNullable<AccountSwitcherDeps["localWallets"]> | "limitReached" {
    const wallets = ctx.localWallets;
    if (wallets === undefined) throw new AccountSwitchError("localWalletUnavailable");
    ctx.assertIdle();
    // 闸关 / 满额都在金库动作之前拦：不为一个加不进来的账户生成 seed、也不白弹一次认证。
    ctx.checkGate(options);
    if (ctx.registry.snapshot().accounts.length >= SAVED_ACCOUNT_LIMIT) return "limitReached";
    return wallets;
  }

  /**
   * 金库已落好一个本地钱包地址 ⇒ 入列并成为活跃账户（账户名：传入的优先，缺省 / 空白按默认命名规则）。金库动作期间另一次切换可能已开始
   * （await 之后重读）。金库里那把 key 不回滚——它属于本地钱包，不是账户；删要过 user presence，由「删除钱包」收口。
   */
  function enterLocalAccount(
    address: Address,
    source: AccountSource,
    nickname: string | undefined,
    options: AccountSwitchGateOptions,
  ): "added" | "limitReached" {
    if (ctx.isSwitching()) throw new AccountSwitchError("busy");
    ctx.passGate(options);
    ctx.resetAccountSurfaces?.();
    ctx.setState({ phase: "switching", from: ctx.registry.snapshot().activeAddress, to: address });
    ctx.invalidateSession();
    try {
      // 金库动作期间列表被别处加满（竞态兜底）：钱包留在本机，同上不回滚。
      if (ctx.registry.add({ address, source, nickname }) === "limitReached") return "limitReached";
      return "added";
    } finally {
      ctx.setState(IDLE);
    }
  }

  async function createLocalWallet(
    options: AccountSwitchGateOptions = {},
  ): Promise<CreateLocalWalletOutcome> {
    const wallets = localPrecheck(options);
    if (wallets === "limitReached") return { outcome: "limitReached" };
    const created = await ctx.whileLocal(() => wallets.create());
    if (!created.ok) return { outcome: "rejected", reason: created.reason };
    const address = normalizeAddress(created.address);
    const vaultId = normalizeAddress(created.wallet.vaultId);
    const entered = enterLocalAccount(
      address,
      { kind: "localSeed", vaultId, index: 0 },
      undefined,
      options,
    );
    return entered === "added"
      ? { outcome: "added", address, vaultId, backupQueued: created.backupQueued }
      : { outcome: entered };
  }

  /** 导入地址在本地钱包里的账户来源：seed 钱包按它的派生索引（导入的私钥恰是某个派生账户也归 seed），否则导入私钥。 */
  function localSourceOf(wallet: LocalWallet, address: Address): AccountSource {
    if (wallet.kind === "importedKey") return { kind: "importedKey", vaultId: wallet.vaultId };
    const index = wallet.accounts.find((account) => account.address === address)?.index ?? 0;
    return { kind: "localSeed", vaultId: wallet.vaultId, index };
  }

  async function importLocalWallet(
    input: {
      readonly kind: "mnemonic" | "privateKey";
      readonly handle: SecretInputHandle;
      readonly walletName?: string;
    },
    options: AccountSwitchGateOptions = {},
  ): Promise<ImportLocalWalletOutcome> {
    const wallets = localPrecheck(options);
    if (wallets === "limitReached") return { outcome: "limitReached" };
    const imported = await ctx.whileLocal(() =>
      input.kind === "mnemonic"
        ? wallets.importMnemonic(
            input.handle,
            input.walletName === undefined ? undefined : { walletName: input.walletName },
          )
        : wallets.importPrivateKey(input.handle),
    );
    if (!imported.ok) return { outcome: "rejected", reason: imported.reason };
    const address = normalizeAddress(imported.address);
    if (ctx.findAccount(address) !== undefined) {
      await enterExisting(address, options);
      return { outcome: "existing", address };
    }
    const entered = enterLocalAccount(
      address,
      localSourceOf(imported.wallet, address),
      undefined,
      options,
    );
    if (entered === "limitReached") return { outcome: "limitReached" };
    return {
      outcome: "added",
      address,
      vaultId: normalizeAddress(imported.wallet.vaultId),
      backupRequired: !isBackedUp(imported.wallet) && !imported.backupQueued,
    };
  }

  async function deriveLocalAccount(
    input: {
      readonly vaultId: Address;
      readonly nickname?: string;
      readonly withSignIn?: boolean;
    },
    options: AccountSwitchGateOptions = {},
  ): Promise<DeriveLocalAccountOutcome> {
    const wallets = localPrecheck(options);
    if (wallets === "limitReached") return { outcome: "limitReached" };
    const derived = await ctx.whileLocal(() =>
      wallets.deriveAccount(input.vaultId, { withSignIn: input.withSignIn === true }),
    );
    if (!derived.ok) return { outcome: "rejected", reason: derived.reason };
    const address = normalizeAddress(derived.account.address);
    const entered = enterLocalAccount(
      address,
      { kind: "localSeed", vaultId: derived.wallet.vaultId, index: derived.account.index },
      input.nickname,
      options,
    );
    return entered === "added"
      ? {
          outcome: "added",
          address,
          index: derived.account.index,
          signInAuthorized: derived.signInAuthorized,
        }
      : { outcome: entered };
  }

  /** 此刻可见的已保存账户地址（隐藏账户口径归 domain 的 `visibleSavedAccounts`）。 */
  function visibleAddresses(): ReadonlySet<Address> {
    return new Set(
      visibleSavedAccounts(ctx.registry.snapshot().accounts).map((account) => account.address),
    );
  }

  async function restoreFromCloud(
    input: { readonly handle: SecretInputHandle },
    options: AccountSwitchGateOptions = {},
  ): Promise<RestoreFromCloudOutcome> {
    let wallets: ReturnType<typeof localPrecheck>;
    try {
      wallets = localPrecheck(options);
    } catch (error) {
      await ctx.localWallets?.discardPassword(input.handle);
      throw error;
    }
    if (wallets === "limitReached") {
      await ctx.localWallets?.discardPassword(input.handle);
      return { outcome: "limitReached" };
    }
    const restored = await ctx.whileLocal(() => wallets.restoreCloudBackups(input.handle));
    if (!restored.ok)
      return restored.reason === "cloudUnavailable"
        ? { outcome: "rejected", reason: restored.reason, unavailable: restored.unavailable }
        : { outcome: "rejected", reason: restored.reason };
    const { rejectedEntries } = restored;
    // 入列顺序：钱包按封装先后、组内按索引；同一地址只取第一次出现
    const seen = new Set<Address>();
    const candidates = [
      ...restored.wallets.flatMap(({ wallet, accounts }) =>
        accounts.map((account) => ({
          address: normalizeAddress(account.address),
          source: localSourceOf(wallet, normalizeAddress(account.address)),
          nickname: account.name,
          hidden: account.hidden,
        })),
      ),
    ].filter((candidate) => {
      if (seen.has(candidate.address)) return false;
      seen.add(candidate.address);
      return true;
    });
    if (candidates.length === 0) return { outcome: "nothingToRestore", rejectedEntries };
    const fresh = candidates.filter(
      (candidate) => ctx.findAccount(candidate.address) === undefined,
    );
    if (fresh.length === 0) {
      // 全在列表：切到其中第一个可见的；全是用户自己隐藏的 ⇒ 不替用户取消隐藏，活跃账户不动
      const visible = visibleAddresses();
      const landing = candidates.find((candidate) => visible.has(candidate.address));
      if (landing === undefined) {
        const active = ctx.registry.snapshot().activeAddress;
        if (active === undefined) throw new AccountSwitchError("localWalletUnavailable");
        return { outcome: "existing", address: active, rejectedEntries };
      }
      await enterExisting(landing.address, options);
      return { outcome: "existing", address: landing.address, rejectedEntries };
    }
    // 金库动作期间另一次切换可能已开始、列表可能被别处加满（await 之后重读）；同 enterLocalAccount，金库里恢复出的 key
    // 不回滚。满额在作废会话之前判：一个都加不进来就不该动当前账户。
    if (ctx.isSwitching()) throw new AccountSwitchError("busy");
    if (ctx.registry.snapshot().accounts.length >= SAVED_ACCOUNT_LIMIT)
      return { outcome: "limitReached" };
    ctx.passGate(options);
    ctx.resetAccountSurfaces?.();
    ctx.setState({
      phase: "switching",
      from: ctx.registry.snapshot().activeAddress,
      // 恢复后落在第一个可见的新账户上
      to: fresh.find((candidate) => !candidate.hidden)?.address,
    });
    ctx.invalidateSession();
    try {
      const added: typeof fresh = [];
      for (const candidate of fresh) {
        const { address, source, nickname } = candidate;
        if (ctx.registry.add({ address, source, nickname }) === "limitReached") break;
        added.push(candidate);
      }
      // 隐藏状态随备份回来（ADR-0182 决策 4）；隐藏不了的（会让列表没有可见账户）保持可见
      for (const candidate of added) if (candidate.hidden) ctx.registry.hide(candidate.address);
      // 逐个入列时活跃指针跟着最后一个走；恢复完落在第一个可见的新账户上（满额已在上面判过，至少入列了一个）
      const visibleNow = visibleAddresses();
      const visible = added.find((candidate) => visibleNow.has(candidate.address))?.address;
      const active = visible ?? ctx.registry.snapshot().activeAddress ?? added[0]?.address;
      if (active === undefined) throw new AccountSwitchError("localWalletUnavailable");
      ctx.registry.activate(active);
      return {
        outcome: "restored",
        address: active,
        addresses: added.map((candidate) => candidate.address),
        skipped: fresh.length - added.length,
        rejectedEntries,
      };
    } finally {
      ctx.setState(IDLE);
    }
  }

  /** 列表里属于该本地钱包的账户。 */
  function accountsOfWallet(vaultId: Address): SavedAccount[] {
    const normalized = normalizeAddress(vaultId);
    return ctx.registry
      .snapshot()
      .accounts.filter(
        (account) =>
          (account.source.kind === "localSeed" || account.source.kind === "importedKey") &&
          normalizeAddress(account.source.vaultId) === normalized,
      );
  }

  async function deleteLocalWallet(
    vaultId: Address,
    options: AccountSwitchGateOptions = {},
  ): Promise<DeleteLocalWalletOutcome> {
    const wallets = ctx.localWallets;
    if (wallets === undefined) throw new AccountSwitchError("localWalletUnavailable");
    ctx.assertIdle();
    // 删完列表会空 ⇒ 拒绝（回到首次使用的唯一出口是重置钱包），在碰金库 / 弹认证之前。
    const doomed = accountsOfWallet(vaultId);
    if (doomed.length > 0 && doomed.length === ctx.registry.snapshot().accounts.length) {
      return { outcome: "rejected", reason: "wouldEmptyList" };
    }
    // 会动到活跃会话（删的账户里有活跃的）就先过闸：闸关时连认证都不弹、金库一把不删。
    if (doomed.some(ctx.removalTouchesSession)) {
      ctx.checkGate(options);
    }
    const deleted = await ctx.whileLocal(() => wallets.deleteWallet(vaultId));
    if (!deleted.ok) return { outcome: "rejected", reason: deleted.reason };
    // 名下账户整批一次移除：活跃指针一步落到别的钱包的存活账户，不会先落到同钱包即将被删的兄弟账户上
    await removeAccounts(
      accountsOfWallet(vaultId).map((account) => account.address),
      options,
    );
    return {
      outcome: "deleted",
      removedAddresses: deleted.removedAddresses,
      cloudBackup: deleted.cloudBackup,
    };
  }

  async function resetLocalWallets(options: AccountSwitchGateOptions = {}): Promise<void> {
    const wallets = ctx.localWallets;
    if (wallets === undefined) throw new AccountSwitchError("localWalletUnavailable");
    ctx.assertIdle();
    // 重置一定动到活跃会话：先过闸（在途写动作 ⇒ 拒绝；活跃 Chase 须确认并在此停掉），闸关时连认证都不弹、金库一把不动。
    // 闸只在不可逆的清金库之前过一次；之后的整批遗忘不再复核（见 `removeAccounts` 的 `gated`）。
    ctx.passGate(options);
    // 一次 user presence 清空金库与钱包元数据；用户取消认证 ⇒ 抛出，列表与金库都不变。
    await ctx.whileLocal(() => wallets.deleteAllWallets());
    // 全部已保存账户整批移除：清各账户本机态与通知，列表清空、无活跃指针。
    await removeAccounts(
      ctx.registry.snapshot().accounts.map((account) => account.address),
      options,
      { gated: false },
    );
  }

  return {
    createLocalWallet,
    importLocalWallet,
    deriveLocalAccount,
    restoreFromCloud,
    deleteLocalWallet,
    resetLocalWallets,
  };
}
