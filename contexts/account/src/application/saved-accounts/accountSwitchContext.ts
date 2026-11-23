/**
 * 账户切换的协作上下文：前置闸、切换态、本地钱包命令在途（`localInFlight` / `localCommands`）
 * 和 registry。切换阶段与金库阶段都改这一份，不各持一份闸。
 */
import { normalizeAddress, type Address } from "@sigla/shared-kernel";

import { activeSavedAccount, type SavedAccount } from "../../domain/saved-accounts/savedAccount";
import {
  AccountSwitchError,
  type AccountSwitcherDeps,
  type AccountSwitchGate,
  type AccountSwitchGateOptions,
  type AccountSwitchState,
} from "./accountSwitcherTypes";

export const IDLE: AccountSwitchState = { phase: "idle" };
export const GATE_OPEN: AccountSwitchGate = { kind: "open" };
const GATE_WRITE_IN_FLIGHT: AccountSwitchGate = { kind: "blocked", reason: "writeInFlight" };

export function sameAddress(a: Address | undefined, b: Address): boolean {
  return a !== undefined && normalizeAddress(a) === normalizeAddress(b);
}

export interface AccountSwitchContext {
  readonly registry: AccountSwitcherDeps["registry"];
  readonly localWallets: AccountSwitcherDeps["localWallets"];
  readonly forgetLocalState: AccountSwitcherDeps["forgetLocalState"];
  readonly invalidateSession: () => void;
  readonly resetAccountSurfaces: (() => void) | undefined;
  readonly state: () => AccountSwitchState;
  readonly setState: (next: AccountSwitchState) => void;
  readonly isSwitching: () => boolean;
  readonly assertIdle: () => void;
  readonly gate: () => AccountSwitchGate;
  readonly checkGate: (options: AccountSwitchGateOptions) => AccountSwitchGate;
  readonly passGate: (options?: AccountSwitchGateOptions) => void;
  readonly findAccount: (address: Address) => SavedAccount | undefined;
  readonly removalTouchesSession: (target: SavedAccount) => boolean;
  readonly whileLocal: <T>(run: () => Promise<T>) => Promise<T>;
  readonly asLocalCommand: <A extends unknown[], R>(
    command: (...args: A) => Promise<R>,
  ) => (...args: A) => Promise<R>;
  readonly whenLocalCommandsSettled: <T>(run: () => T | Promise<T>) => Promise<T>;
  readonly publishedAccount: () => SavedAccount | undefined;
  readonly subscribe: (listener: () => void) => () => void;
}

export function createAccountSwitchContext(deps: AccountSwitcherDeps): AccountSwitchContext {
  const {
    registry,
    invalidateSession,
    localWallets,
    guards,
    resetAccountSurfaces,
    forgetLocalState,
  } = deps;
  const listeners = new Set<() => void>();
  let state: AccountSwitchState = IDLE;
  // 本地钱包命令在途（新建 / 导入 / 派生 / 删除钱包，等金库、可能弹认证）：期间不受理第二次，免得连点生成两粒 seed
  // 或派生出两个账户。
  let localInFlight = false;
  // 本地钱包命令连同其入列 / 移除的整段编排在途数（比 `localInFlight` 宽：金库动作之后的入列也算）。
  let localCommands = 0;
  let settledWaiters: Array<() => void> = [];
  // 闸快照按 Chase 数缓存：同一裁决返回同一引用（useSyncExternalStore 契约）。
  let confirmGate: Extract<AccountSwitchGate, { kind: "confirmStopChase" }> | null = null;

  function emit(): void {
    for (const listener of listeners) listener();
  }

  function gate(): AccountSwitchGate {
    if (guards === undefined) return GATE_OPEN;
    if (guards.inFlightWrites.count() > 0) return GATE_WRITE_IN_FLIGHT;
    const chaseCount = guards.chase.activeCount();
    if (chaseCount === 0) return GATE_OPEN;
    if (confirmGate?.chaseCount !== chaseCount)
      confirmGate = { kind: "confirmStopChase", chaseCount };
    return confirmGate;
  }

  /** 只裁决不动手：闸关或需确认未确认 ⇒ 拒绝；放行时回报此刻的裁决。 */
  function checkGate(options: AccountSwitchGateOptions): AccountSwitchGate {
    const current = gate();
    if (current.kind === "blocked") throw new AccountSwitchError(current.reason);
    if (current.kind === "confirmStopChase" && options.stopChaseSessions !== true) {
      throw new AccountSwitchError("chaseConfirmationRequired");
    }
    return current;
  }

  /** 过闸：裁决通过后停掉已确认的 Chase 会话。 */
  function passGate(options: AccountSwitchGateOptions = {}): void {
    if (checkGate(options).kind === "confirmStopChase") guards?.chase.stopAll();
  }

  function setState(next: AccountSwitchState): void {
    state = next;
    emit();
  }

  // 已发布账户：切换中恒 undefined；未变时引用不变（useSyncExternalStore 契约由注册表快照保证）。
  function publishedAccount(): SavedAccount | undefined {
    if (state.phase === "switching") return undefined;
    return activeSavedAccount(registry.snapshot());
  }

  /** 删除会不会动到活跃会话：只有删活跃账户会（三元来源都没有别的会话腿要结束）。 */
  function removalTouchesSession(target: SavedAccount): boolean {
    return target.address === registry.snapshot().activeAddress;
  }

  function findAccount(address: Address): SavedAccount | undefined {
    return registry.snapshot().accounts.find((account) => sameAddress(account.address, address));
  }

  function isSwitching(): boolean {
    return state.phase === "switching";
  }

  /** 没有别的切换 / 本地钱包命令在途；否则 `busy`。 */
  function assertIdle(): void {
    if (isSwitching() || localInFlight) throw new AccountSwitchError("busy");
  }

  /** 包一条本地钱包命令的整段编排；最后一条编排完时同步叫醒 `whenLocalCommandsSettled` 的等待者。 */
  function asLocalCommand<A extends unknown[], R>(
    command: (...args: A) => Promise<R>,
  ): (...args: A) => Promise<R> {
    return async (...args) => {
      localCommands += 1;
      try {
        return await command(...args);
      } finally {
        localCommands -= 1;
        if (localCommands === 0) {
          const waiters = settledWaiters;
          settledWaiters = [];
          for (const wake of waiters) wake();
        }
      }
    };
  }

  function whenLocalCommandsSettled<T>(run: () => T | Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const wake = () => {
        try {
          resolve(run());
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      };
      if (localCommands === 0) wake();
      else settledWaiters.push(wake);
    });
  }

  async function whileLocal<T>(run: () => Promise<T>): Promise<T> {
    localInFlight = true;
    try {
      return await run();
    } finally {
      localInFlight = false;
    }
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    const releaseWrites = guards?.inFlightWrites.subscribe(listener);
    const releaseChase = guards?.chase.subscribe(listener);
    // 删除闸看列表（谁是活跃账户）——列表变了也要通知。
    const releaseRegistry = registry.subscribe(listener);
    return () => {
      listeners.delete(listener);
      releaseWrites?.();
      releaseChase?.();
      releaseRegistry();
    };
  }

  return {
    registry,
    localWallets,
    forgetLocalState,
    invalidateSession,
    resetAccountSurfaces,
    state: () => state,
    setState,
    isSwitching,
    assertIdle,
    gate,
    checkGate,
    passGate,
    findAccount,
    removalTouchesSession,
    whileLocal,
    asLocalCommand,
    whenLocalCommandsSettled,
    publishedAccount,
    subscribe,
  };
}
