import { apiWalletRevocation, type ApiWallet, type ApiWalletComputerSession } from "./apiWallets";

/**
 * Access（设置重构 v2，SIGLA-2075）：账户页「能替这个账户下单的全部 key」，数据源就是 API Wallets 读模型（链上 `extraAgents`
 * × 本机 agent × 设备会话），不另建聚合。
 *
 * - **Owner 行**（This iPhone）= master，不在 `extraAgents` 里，只展示、没有撤销。本机交易 agent（`thisDevice`）并进这一行
 *   （`ownerAgent`），不进 `keys`；本机 agent 不在链上时 `ownerAgent` 为 null，Owner 行照在。
 * - **keys** = 其余每一把链上 key，顺序同读模型（Sigla 各端在前、第三方在后、过期垫底），各带自己的撤销路径。
 */

/**
 * 一把 key 的撤销路径（按归属，不按屏）：
 * - `botDelegation`：Bot 的 agent 只能走 bot 委托撤销（服务端销毁委托 key + 手机签顶替，金库只认带 attestation 的 `sigla-bot` 授权）；
 * - `logOutComputer`：有会话的 Sigla 电脑走设备会话撤销（撤链上 agent + 结束会话，写 `agentRevokedAt`，含已登出但 key 仍在链上的待撤销态）；
 * - `revoke`：其余直接同名 `approveAgent` 指向零地址（master 签）；
 * - `none`：unnamed，同名重批指不中它。
 *
 * 已过期未剪枝的照样可撤（仍占名额）。
 */
export type AccessRevocation = "botDelegation" | "logOutComputer" | "revoke" | "none";

export interface AccessKey {
  readonly wallet: ApiWallet;
  readonly revocation: AccessRevocation;
}

export interface AccessList {
  /** 并进 Owner 行的本机交易 agent；不在链上则 null。 */
  readonly ownerAgent: ApiWallet | null;
  readonly keys: readonly AccessKey[];
}

function revocationOf(wallet: ApiWallet): AccessRevocation {
  const route = apiWalletRevocation(wallet);
  return route === "botSettings" ? "botDelegation" : route;
}

/** 把 API Wallets 读模型拆成 Owner 行（含本机 agent）与可撤的 key 列表。 */
export function accessListOf(wallets: readonly ApiWallet[]): AccessList {
  let ownerAgent: ApiWallet | null = null;
  const keys: AccessKey[] = [];
  for (const wallet of wallets) {
    if (wallet.owner.kind === "thisDevice") ownerAgent = wallet;
    else keys.push({ wallet, revocation: revocationOf(wallet) });
  }
  return { ownerAgent, keys };
}

/** 三条撤销出口，壳按各自平台注入；返回值类型由壳定（通常是 Promise）。 */
export interface AccessRevokers<R> {
  /** 零地址 `approveAgent` 撤销。 */
  readonly revoke: (wallet: ApiWallet) => R;
  /** 设备会话撤销：撤链上 agent + 结束会话。 */
  readonly logOutComputer: (wallet: ApiWallet, session: ApiWalletComputerSession) => R;
  /** bot 委托撤销。 */
  readonly botDelegation: (wallet: ApiWallet) => R;
}

/**
 * 撤销分派规则：按 key 的归属选用例。无用例可跑（unnamed）返回 null。
 * 规则只在这一处，屏只管调用与反馈，不自己 switch。
 */
export function revokeAccessKey<R>(key: AccessKey, revokers: AccessRevokers<R>): R | null {
  const { wallet } = key;
  switch (key.revocation) {
    case "botDelegation":
      return revokers.botDelegation(wallet);
    case "logOutComputer":
      return wallet.owner.kind === "siglaComputer" && wallet.owner.session !== null
        ? revokers.logOutComputer(wallet, wallet.owner.session)
        : revokers.revoke(wallet);
    case "revoke":
      return revokers.revoke(wallet);
    case "none":
      return null;
  }
}
