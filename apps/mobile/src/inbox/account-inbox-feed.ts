import type { TerminalInbox } from "@sigo/terminals/contract";

// 账号下每台电脑各订阅一条 Inbox 流，在手机上合并（SIGO-75）。本文件只管订阅生命周期与每台电脑的最后状态，
// 不含 React：界面经 `subscribe` / `snapshot` 接入（useSyncExternalStore）。

/** 账号服务「我的电脑」里的一台电脑。 */
export interface AccountComputer {
  id: string;
  name: string;
  online: boolean;
  lastSeenAt?: Date | null;
}

/**
 * 一台电脑在手机 Inbox 里的状态。`inbox` 是最后收到的 Inbox；电脑离线或流断开时保留，
 * `connected` 变为 false，界面据此把它的条目标成离线，恢复后新快照直接替换。
 */
export interface ComputerInbox {
  computer: AccountComputer;
  inbox: TerminalInbox | undefined;
  connected: boolean;
  /** 订阅失败。只有本机曾连接这条流并观察到断开时，才有断连时间。 */
  failure?: { disconnectedAt: number | null } | undefined;
  /** 电脑拒绝这台手机（不在账号里、已撤销、需批准被拒）：不再自动重连，界面显示原因。 */
  refused: string | undefined;
}

/** 订阅一台电脑的 Inbox 流；流正常结束或抛错都视为断开。 */
export type FollowInbox = (
  environmentId: string,
  signal: AbortSignal,
) => AsyncIterable<TerminalInbox>;

/** 把错误翻成「不再重连」的原因；返回 undefined 表示可以稍后重连。 */
export type RefusalOf = (error: unknown) => string | undefined;

/** 流断开后重新订阅的间隔。 */
export const RESUBSCRIBE_MS = 3000;

interface Subscription {
  state: ComputerInbox;
  /** 运行中的订阅；电脑离线、被拒或已移出账号时为 undefined。 */
  controller: AbortController | undefined;
  token: symbol | undefined;
}

export class AccountInboxFeed {
  readonly #follow: FollowInbox;
  readonly #refusalOf: RefusalOf;
  readonly #retryMs: number;
  readonly #subscriptions = new Map<string, Subscription>();
  readonly #listeners = new Set<() => void>();
  #snapshot: readonly ComputerInbox[] = [];
  /** 暂停时（App 在后台、首页未挂载）不保持任何流，条目保留并标为断开。 */
  #suspended = true;

  constructor(follow: FollowInbox, refusalOf: RefusalOf, retryMs = RESUBSCRIBE_MS) {
    this.#follow = follow;
    this.#refusalOf = refusalOf;
    this.#retryMs = retryMs;
  }

  /**
   * 按账号的电脑列表对齐订阅：在线的电脑开始订阅（已在订阅的不动），离线的停掉但保留最后的 Inbox，
   * 移出账号的连同条目一起删掉。列表顺序即界面里电脑的顺序。
   */
  sync(computers: readonly AccountComputer[]): void {
    const ids = new Set(computers.map(({ id }) => id));
    for (const [id, subscription] of this.#subscriptions) {
      if (ids.has(id)) continue;
      subscription.controller?.abort();
      this.#subscriptions.delete(id);
    }
    const order = new Map<string, Subscription>();
    for (const computer of computers) {
      const subscription = this.#subscriptions.get(computer.id) ?? {
        state: { computer, inbox: undefined, connected: false, refused: undefined },
        controller: undefined,
        token: undefined,
      };
      subscription.state = { ...subscription.state, computer };
      if (!computer.online) {
        subscription.controller?.abort();
        subscription.controller = undefined;
        subscription.state = { ...subscription.state, connected: false };
      } else if (!this.#suspended && !subscription.controller && !subscription.state.refused) {
        this.#start(computer.id, subscription);
      }
      order.set(computer.id, subscription);
    }
    this.#subscriptions.clear();
    for (const [id, subscription] of order) this.#subscriptions.set(id, subscription);
    this.#publish();
  }

  /** 被拒的电脑重新尝试（例如用户在电脑上恢复了这台手机）。 */
  retry(environmentId: string): void {
    const subscription = this.#subscriptions.get(environmentId);
    if (
      this.#suspended ||
      !subscription ||
      subscription.state.connected ||
      !subscription.state.computer.online
    )
      return;
    subscription.controller?.abort();
    subscription.state = { ...subscription.state, refused: undefined };
    this.#start(environmentId, subscription);
    this.#publish();
  }

  /** 开始保持在线电脑的流（App 回到前台）。 */
  resume(): void {
    if (!this.#suspended) return;
    this.#suspended = false;
    this.sync([...this.#subscriptions.values()].map(({ state }) => state.computer));
  }

  /** 停掉所有流（App 进入后台）；最后的条目保留，标为断开，恢复后新快照替换。 */
  suspend(): void {
    this.#suspended = true;
    for (const subscription of this.#subscriptions.values()) {
      subscription.controller?.abort();
      subscription.controller = undefined;
      subscription.state = { ...subscription.state, connected: false };
    }
    this.#publish();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  snapshot = (): readonly ComputerInbox[] => this.#snapshot;

  /** 一次已连上的 Inbox 流身份。重新连上后的操作必须由用户重新触发。 */
  connectionToken(environmentId: string): symbol | undefined {
    const subscription = this.#subscriptions.get(environmentId);
    return subscription?.state.connected ? subscription.token : undefined;
  }

  #start(environmentId: string, subscription: Subscription) {
    const controller = new AbortController();
    subscription.controller = controller;
    void this.#run(environmentId, subscription, controller.signal);
  }

  async #run(environmentId: string, subscription: Subscription, signal: AbortSignal) {
    while (!signal.aborted) {
      let refused: string | undefined;
      try {
        for await (const inbox of this.#follow(environmentId, signal)) {
          if (signal.aborted) return;
          this.#update(subscription, {
            inbox,
            connected: true,
            failure: undefined,
            refused: undefined,
          });
        }
      } catch (error) {
        if (signal.aborted) return;
        refused = this.#refusalOf(error);
      }
      if (signal.aborted) return;
      if (refused) subscription.controller = undefined;
      this.#update(subscription, {
        connected: false,
        failure: {
          disconnectedAt:
            subscription.state.failure?.disconnectedAt ??
            (subscription.state.connected ? Date.now() : null),
        },
        refused,
        ...(refused && { inbox: undefined }),
      });
      if (refused || signal.aborted) return;
      await pause(this.#retryMs, signal);
    }
  }

  #update(subscription: Subscription, change: Partial<ComputerInbox>) {
    if (change.connected && !subscription.state.connected) subscription.token = Symbol();
    subscription.state = { ...subscription.state, ...change };
    this.#publish();
  }

  #publish() {
    this.#snapshot = [...this.#subscriptions.values()].map(({ state }) => state);
    for (const listener of this.#listeners) listener();
  }
}

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}
