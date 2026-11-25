import { HANDOFF_DWELL_MS, HANDOFF_TTL_MS, type Handoff } from "../handoff.ts";
import type { TerminalInbox } from "../inbox.ts";
import type { TerminalTarget } from "./terminal-control.ts";

/** 查终端此刻的显示名；终端已不在或不是 live 时返回 undefined（不产生接力）。 */
export type ResolveHandoffTitle = (
  target: TerminalTarget,
  signal: AbortSignal,
) => Promise<string | undefined>;

export interface HandoffTrackerOptions {
  now?: () => number;
  dwellMs?: number;
  ttlMs?: number;
}

/** 带 Inbox 的投影来源（Companion 里是套上 Inbox 标记的 Agent 投影）。 */
export interface InboxProjectionSource<T extends { inbox: TerminalInbox }> {
  current(): T | undefined;
  subscribe(listener: () => void): () => void;
}

function sameTarget(a: TerminalTarget, b: TerminalTarget) {
  return a.coreId === b.coreId && a.address === b.address;
}

/**
 * 桌面焦点与离开状态（环境持有、瞬态）推出的接力条目。桌面经宿主通道报告最后聚焦的终端（连同聚焦起点）
 * 和离开 / 回来；离开时焦点已停留够久就查一次终端名，得到接力条目，到期、回到电脑或有设备打开了这个终端时清掉。
 * 时间都来自同一台电脑的时钟，宿主重启 Companion 后按原时间补发，结果不变。
 */
export class HandoffTracker {
  readonly #environmentId: string;
  readonly #resolveTitle: ResolveHandoffTitle;
  readonly #now: () => number;
  readonly #dwellMs: number;
  readonly #ttlMs: number;
  readonly #listeners = new Set<() => void>();
  #focus: { target: TerminalTarget; since: number } | undefined;
  #awaySince: number | undefined;
  #handoff: Handoff | undefined;
  /** 正在查终端名的那次离开；回来、打开或关闭时中止。 */
  #pending: { target: TerminalTarget; controller: AbortController } | undefined;
  #expiry: ReturnType<typeof setTimeout> | undefined;

  constructor(
    environmentId: string,
    resolveTitle: ResolveHandoffTitle,
    options: HandoffTrackerOptions = {},
  ) {
    this.#environmentId = environmentId;
    this.#resolveTitle = resolveTitle;
    this.#now = options.now ?? Date.now;
    this.#dwellMs = options.dwellMs ?? HANDOFF_DWELL_MS;
    this.#ttlMs = options.ttlMs ?? HANDOFF_TTL_MS;
  }

  /** 桌面最后聚焦的终端（`null` 表示没有聚焦任何终端）与聚焦起点；不影响已产生的接力。 */
  focus(target: TerminalTarget | null, since: number): void {
    this.#focus = target
      ? { target: { coreId: target.coreId, address: target.address }, since }
      : undefined;
  }

  /** 电脑锁屏 / 空闲（away）或用户回来。回来即清掉接力；重复的离开不重算。 */
  presence(away: boolean, at: number): void {
    if (!away) {
      this.#awaySince = undefined;
      this.#cancelPending();
      this.#set(undefined);
      return;
    }
    if (this.#awaySince !== undefined) return;
    this.#awaySince = at;
    const focus = this.#focus;
    if (!focus || at - focus.since < this.#dwellMs) return;
    const expiresAt = at + this.#ttlMs;
    if (expiresAt <= this.#now()) return;
    const controller = new AbortController();
    this.#pending = { target: focus.target, controller };
    void this.#resolveTitle(focus.target, controller.signal).then(
      (title) => {
        if (controller.signal.aborted) return;
        this.#pending = undefined;
        if (title === undefined) return;
        this.#set({
          reference: { environmentId: this.#environmentId, ...focus.target },
          title,
          leftAt: at,
          expiresAt,
        });
      },
      () => {
        // 查不到（core 断开等）就不产生接力；不重试，用户回来再离开时重新算。
        if (this.#pending?.controller === controller) this.#pending = undefined;
      },
    );
  }

  /** 有设备经本 Companion 打开了某个终端：接力指向它时清掉。 */
  opened(target: TerminalTarget): void {
    if (this.#pending && sameTarget(this.#pending.target, target)) this.#cancelPending();
    if (this.#handoff && sameTarget(this.#handoff.reference, target)) this.#set(undefined);
  }

  current(): Handoff | undefined {
    return this.#handoff;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** 给 Inbox 来源带上接力条目：投影或接力变化都通知。 */
  attach<T extends { inbox: TerminalInbox }>(
    source: InboxProjectionSource<T>,
  ): InboxProjectionSource<T> {
    return {
      current: () => {
        const projected = source.current();
        const handoff = this.#handoff;
        if (!projected) return projected;
        if (!handoff) return projected;
        return { ...projected, inbox: { ...projected.inbox, handoff } };
      },
      subscribe: (listener) => {
        const offSource = source.subscribe(listener);
        const offHandoff = this.subscribe(listener);
        return () => {
          offSource();
          offHandoff();
        };
      },
    };
  }

  close(): void {
    this.#cancelPending();
    clearTimeout(this.#expiry);
    this.#listeners.clear();
  }

  #cancelPending() {
    this.#pending?.controller.abort();
    this.#pending = undefined;
  }

  #set(handoff: Handoff | undefined) {
    clearTimeout(this.#expiry);
    this.#expiry = undefined;
    if (!handoff && !this.#handoff) return;
    this.#handoff = handoff;
    if (handoff)
      this.#expiry = setTimeout(
        () => this.#set(undefined),
        Math.max(0, handoff.expiresAt - this.#now()),
      );
    for (const listener of this.#listeners) listener();
  }
}
