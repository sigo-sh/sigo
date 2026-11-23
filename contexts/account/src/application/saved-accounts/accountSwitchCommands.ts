/**
 * 账户切换阶段：切到已保存账户、移除、隐藏 / 取消隐藏。金库的创建与销毁不在这里。
 * 入列已有地址（`enterExisting`）和整批移除（`removeAccounts`）留给金库阶段调用，仍走同一份上下文。
 */
import type { Address } from "@sigla/shared-kernel";

import {
  activeSavedAccount,
  hideSavedAccount,
  type SavedAccount,
} from "../../domain/saved-accounts/savedAccount";
import { GATE_OPEN, IDLE, sameAddress, type AccountSwitchContext } from "./accountSwitchContext";
import {
  AccountSwitchError,
  type AccountSwitchGate,
  type AccountSwitchGateOptions,
  type AccountSwitchOutcome,
} from "./accountSwitcherTypes";

export function createAccountSwitchCommands(ctx: AccountSwitchContext) {
  // 三元来源没有会话要等：切换同步落定；对外仍是 Promise 契约（拒绝 = 以 `AccountSwitchError` reject）。
  function switchTo(
    address: Address,
    options: AccountSwitchGateOptions = {},
  ): Promise<AccountSwitchOutcome> {
    // executor 同步抛出即 reject。
    return new Promise((resolve) => resolve(switchNow(address, options)));
  }

  /**
   * 再次添加一个已在列表的账户（导入 / 恢复命中它）= 切过去；命中的是隐藏账户 ⇒ 用户要用它，取消隐藏再切过去。
   * 对外 `switchTo` 不取消隐藏（隐藏账户不在切换页，切不过去）。
   */
  function enterExisting(
    address: Address,
    options: AccountSwitchGateOptions,
  ): Promise<AccountSwitchOutcome> {
    return new Promise((resolve) => resolve(switchNow(address, options, { reveal: true })));
  }

  function switchNow(
    address: Address,
    options: AccountSwitchGateOptions,
    { reveal = false }: { readonly reveal?: boolean } = {},
  ): AccountSwitchOutcome {
    if (ctx.state().phase === "switching") throw new AccountSwitchError("busy");
    const snapshot = ctx.registry.snapshot();
    const target = snapshot.accounts.find((account) => sameAddress(account.address, address));
    if (target === undefined) throw new AccountSwitchError("unknownAccount");
    if (target.hidden && !reveal) throw new AccountSwitchError("hiddenAccount");
    const from = activeSavedAccount(snapshot);
    if (from?.address === target.address) return "alreadyActive";

    ctx.passGate(options);
    ctx.resetAccountSurfaces?.();
    ctx.setState({ phase: "switching", from: from?.address, to: target.address });
    ctx.invalidateSession();
    // 再添加同一地址同一来源 = 取消隐藏 + 设为活跃 + 刷新最近使用（`addSavedAccount` 的 existing 分支）。
    if (target.hidden) ctx.registry.add({ address: target.address, source: target.source });
    else ctx.registry.activate(target.address);
    ctx.setState(IDLE);
    return "switched";
  }

  function removalGate(address: Address): AccountSwitchGate {
    const target = ctx.findAccount(address);
    if (target === undefined || !ctx.removalTouchesSession(target)) return GATE_OPEN;
    return ctx.gate();
  }

  /** 清理该账户的本机密钥与本机态；尽力而为，失败收集起来交给调用方报出。 */
  async function forget(target: SavedAccount): Promise<unknown[]> {
    if (ctx.forgetLocalState === undefined) return [];
    try {
      await ctx.forgetLocalState(target);
      return [];
    } catch (error) {
      return [error];
    }
  }

  /**
   * 移除一个账户（对外 `remove`）：派生账户只随钱包删、导入私钥账户要走「删除钱包」、移除后列表会空都拒绝
   * （ADR-0181 决策 3）。
   */
  async function remove(address: Address, options: AccountSwitchGateOptions = {}): Promise<void> {
    if (ctx.state().phase === "switching") throw new AccountSwitchError("busy");
    const requested = ctx.findAccount(address);
    if (requested === undefined) throw new AccountSwitchError("unknownAccount");
    if (requested.source.kind === "localSeed") {
      throw new AccountSwitchError("derivedAccountNotRemovable");
    }
    if (requested.source.kind === "importedKey" && ctx.localWallets !== undefined) {
      throw new AccountSwitchError("deleteWalletRequired");
    }
    if (ctx.registry.snapshot().accounts.length <= 1) throw new AccountSwitchError("lastAccount");
    await removeAccounts([address], options);
  }

  // 隐藏没有异步腿（不碰金库、不清本机态）：同步落定，对外仍是 Promise 契约（同 `switchTo`）。
  function hide(address: Address, options: AccountSwitchGateOptions = {}): Promise<void> {
    // executor 同步抛出即 reject。
    return new Promise((resolve) => resolve(hideNow(address, options)));
  }

  function hideNow(address: Address, options: AccountSwitchGateOptions): void {
    if (ctx.state().phase === "switching") throw new AccountSwitchError("busy");
    const target = ctx.findAccount(address);
    if (target === undefined) throw new AccountSwitchError("unknownAccount");
    // 规则只在 domain 判一次（纯函数试算，不落盘）：拒绝原样转成命令错误。
    const verdict = hideSavedAccount(ctx.registry.snapshot(), target.address).outcome;
    if (verdict === "alreadyHidden") return;
    if (verdict !== "hidden") throw new AccountSwitchError(verdict);
    if (!ctx.removalTouchesSession(target)) {
      // 非活跃账户：只改展示状态，人一直留在当前账户上。
      ctx.registry.hide(target.address);
      return;
    }
    // 隐藏活跃账户 = 切到另一个账户：同一套前置闸与切换编排，旧账户的界面面与会话一并作废。
    ctx.passGate(options);
    ctx.resetAccountSurfaces?.();
    ctx.setState({ phase: "switching", from: target.address, to: undefined });
    ctx.invalidateSession();
    try {
      ctx.registry.hide(target.address);
      // 落位的那个账户算一次「使用」：刷新最近使用。
      const landed = ctx.registry.snapshot().activeAddress;
      if (landed !== undefined) ctx.registry.activate(landed);
    } finally {
      ctx.setState(IDLE);
    }
  }

  function unhide(address: Address): Promise<void> {
    return new Promise((resolve) => {
      if (ctx.state().phase === "switching") throw new AccountSwitchError("busy");
      const target = ctx.findAccount(address);
      if (target === undefined) throw new AccountSwitchError("unknownAccount");
      ctx.registry.unhide(target.address);
      resolve();
    });
  }

  /**
   * 一次移除一批账户（删除钱包 / 重置钱包的内部收口，不判上面那些规则——调用方已判过）：整批同一次进出切换态、
   * 同一次改列表，活跃指针**一步**落到存活账户（`removeSavedAccounts`），不经过同批马上也要被移除的兄弟账户。
   */
  async function removeAccounts(
    addresses: readonly Address[],
    options: AccountSwitchGateOptions,
    { gated = true }: { readonly gated?: boolean } = {},
  ): Promise<void> {
    if (ctx.state().phase === "switching") throw new AccountSwitchError("busy");
    if (addresses.length === 0) return;
    const targets = addresses.flatMap((address) => ctx.findAccount(address) ?? []);
    if (targets.length !== addresses.length) throw new AccountSwitchError("unknownAccount");
    const doomed = targets.map((target) => target.address);
    const active = activeSavedAccount(ctx.registry.snapshot());
    if (!targets.some(ctx.removalTouchesSession)) {
      // 非活跃账户：不碰活跃会话，人一直留在当前账户上。
      ctx.registry.removeMany(doomed);
      const failures = await forgetAll(targets);
      if (failures.length > 0) throw new AggregateError(failures, "Failed to forget account");
      return;
    }

    // `gated: false` = 调用方在不可逆动作（清金库）之前已过闸：这里不再复核，免得半路被新来的写动作拒掉而留下
    // 「金库已空、账户还在列表」的半重置态。
    if (gated) ctx.passGate(options);
    ctx.resetAccountSurfaces?.();
    // 先进切换态再动列表：移除活跃账户会让指针立刻落到下一个账户，旧账户的本机态此刻还没清完——
    // 清理期间读路径只能看到骨架。
    ctx.setState({ phase: "switching", from: active?.address, to: undefined });
    ctx.invalidateSession();
    ctx.registry.removeMany(doomed);
    let failures: unknown[] = [];
    try {
      failures = await forgetAll(targets);
    } finally {
      // 落位的那个账户算一次「使用」：刷新最近使用，下次删活跃账户时据此落位。
      const landed = ctx.registry.snapshot().activeAddress;
      if (landed !== undefined) ctx.registry.activate(landed);
      ctx.setState(IDLE);
    }
    if (failures.length > 0) throw new AggregateError(failures, "Failed to forget account");
  }

  async function forgetAll(targets: readonly SavedAccount[]): Promise<unknown[]> {
    const failures: unknown[] = [];
    for (const target of targets) failures.push(...(await forget(target)));
    return failures;
  }

  return {
    switchTo,
    removalGate,
    remove,
    hide,
    unhide,
    enterExisting,
    removeAccounts,
  };
}
