// fills 数据源的协调（NotificationStream DO 的状态与规则，ADR-0174 修订）：一个免费 pilot 共享一条账户 WS，协调对象是部署配额，
// 不按钱包创建连接。DO 类壳只做装配与 alarm；这里管订阅集合对齐、断线恢复、窗口导出与下一拍。
import type { FillPushIntent } from "../contract/pushIntents";
import type { NotificationFill } from "../domain/fillWindows";
import { MAX_FILLS_ACCOUNTS, NOTICE_TTL_MS } from "../domain/pushKinds";
import type { NotificationStore, NotificationUsers } from "./ports";

export type Unsubscribe = () => void;

/** 成交数据源（HL `userFills` WS + `userFillsByTime` 补查；`infrastructure/hl/fillSource`）。 */
export interface FillSource {
  subscribe(
    account: string,
    receive: (fills: NotificationFill[]) => void,
    fail: () => void,
  ): Unsubscribe;
  recover(
    account: string,
    from: number,
    until: number,
    receive: (fills: NotificationFill[]) => void,
  ): Promise<void>;
  close(): void;
}

/**
 * 到期窗口导出的落点：🔒 同步、在删窗口的同一 `transactionSync` 里调（壳接到 DO outbox 的 `enqueue`，ADR-0330 §3），
 * 投出由 {@link FillStreamDeps.deliver} 负责。
 */
export interface FillIntentSink {
  enqueue(intent: FillPushIntent): void;
}

/** NotificationStream 的 DO 存储（窗口 / 账户恢复 / 健康；`infrastructure/sqlite/fillWindowStore`）。 */
export interface FillStreamStore {
  initialize(): void;
  accounts(): string[];
  /** 账户不再有订阅：连同它的窗口、去重键一起删。 */
  dropAccount(account: string): void;
  upsertAccount(account: string, enabledAt: number): void;
  /** 记一笔恢复欠账（不给账户 = 全部账户）：断线 / 订阅失败后要补查。 */
  requireRecovery(account?: string): void;
  progress(account: string): { recovered_until: number; recovery_needed: number };
  /** 补查到 `until` 为止；期间又欠了账（计数变了）就不清，下一轮再补。 */
  markRecovered(account: string, until: number, debt: number): void;
  recoveringCount(): number;
  setConnection(online: boolean): void;
  setLastError(reason: string): void;
  clearLastError(): void;
  health(): { connection: string; error: string | null };
  record(fills: readonly NotificationFill[], now: number): void;
  exportDue(sink: FillIntentSink, owners: ReadonlyMap<string, string>, now: number): void;
  nextWindowDue(): number | null;
}

/** 活跃 fills 订阅 → 主钱包地址（小写）× 主人与最早开通时间。 */
export type FillOwners = Map<string, { userId: string; enabledAt: number }>;

/** 读 fills 主人：活跃 fills 订阅（未失效设备）的 user_id 经 users 换成主钱包地址；查不到的（已删号）跳过。 */
export async function loadFillOwners(
  store: Pick<NotificationStore, "fillOwners">,
  users: Pick<NotificationUsers, "walletOf">,
): Promise<FillOwners> {
  const owners: FillOwners = new Map();
  for (const row of await store.fillOwners()) {
    const wallet = await users.walletOf(row.user_id);
    if (wallet)
      owners.set(wallet.toLowerCase(), {
        userId: row.user_id,
        enabledAt: Date.parse(row.enabled_at),
      });
  }
  return owners;
}

export interface FillStreamDeps {
  readonly store: FillStreamStore;
  readonly alarms: {
    setAlarm(at: number): Promise<void>;
    getAlarm(): Promise<number | null>;
    deleteAlarm(): Promise<void>;
  };
  readonly waitUntil: (promise: Promise<unknown>) => void;
  /** fills 栈可用（开关 + 绑定齐全）且 Queue 在：否则关流、停 alarm。 */
  readonly available: () => boolean;
  readonly owners: () => Promise<FillOwners>;
  readonly sink: () => FillIntentSink;
  /** 把已入 outbox 的意图投出（DO outbox 的 drain）；回 outbox 最早的下次到期时刻，没有 → null。 */
  readonly deliver: () => Promise<number | null>;
  readonly openSource: (onConnection: (online: boolean) => void) => FillSource;
  readonly isValidAccount: (account: string) => boolean;
  readonly now: () => number;
  readonly log: (event: string, fields?: Record<string, unknown>) => void;
}

const HEARTBEAT_MS = 30_000;
const MIN_ALARM_DELAY_MS = 100;
const RECOVERY_OVERLAP_MS = 1000;

export class FillStream {
  private source: FillSource | undefined;
  private readonly subscriptions = new Map<string, Unsubscribe>();
  private syncing: Promise<void> | undefined;
  /** 订阅主人只在订阅集合可能变了时重读（开通 / 撤订 / 撤设备 / cron / 重连都走 `sync()`）；alarm 节拍复用。 */
  private owners: FillOwners | undefined;
  private ownersStale = true;

  private readonly deps: FillStreamDeps;

  constructor(deps: FillStreamDeps) {
    this.deps = deps;
    deps.store.initialize();
  }

  /** 订阅集合可能变了：等在途的一轮跑完（它可能已读过旧主人），再带重读跑一轮。 */
  async sync(): Promise<void> {
    this.ownersStale = true;
    await this.syncing?.catch(() => undefined);
    return this.tick();
  }

  /** alarm 节拍。 */
  tick(): Promise<void> {
    this.syncing ??= this.synchronize().finally(() => {
      this.syncing = undefined;
    });
    return this.syncing;
  }

  status(): { connection: string; error: string | null } {
    return this.deps.store.health();
  }

  private async synchronize(): Promise<void> {
    const { store, alarms } = this.deps;
    if (!this.deps.available()) {
      this.closeSource();
      this.owners = undefined;
      await alarms.deleteAlarm();
      return;
    }
    const now = this.deps.now();
    await alarms.setAlarm(now + HEARTBEAT_MS);
    // 已入 outbox 的意图先投：后面读主人 / 对齐订阅抛错也不挡已导出的推送。
    await this.deps.deliver();
    if (this.ownersStale || !this.owners) {
      // 先清标记再读：读的途中又来 sync()，会重新置脏、下一轮再读。
      this.ownersStale = false;
      try {
        this.owners = await this.deps.owners();
      } catch (error) {
        this.ownersStale = true;
        throw error;
      }
    }
    const owners = this.owners;
    const accounts = new Map<string, number>();
    for (const [account, owner] of owners) accounts.set(account, owner.enabledAt);
    for (const [account, unsubscribe] of this.subscriptions) {
      if (!accounts.has(account)) {
        unsubscribe();
        this.subscriptions.delete(account);
      }
    }
    for (const account of store.accounts()) if (!accounts.has(account)) store.dropAccount(account);
    if (accounts.size > MAX_FILLS_ACCOUNTS) throw new Error("notification capacity exceeded");
    if (accounts.size && !this.source) {
      this.source = this.deps.openSource((online) => {
        store.setConnection(online);
        store.requireRecovery();
        if (online)
          this.deps.waitUntil(this.sync().catch(() => this.reportFailure("recovery_failed")));
        else this.reportFailure("stream_disconnected");
      });
      store.requireRecovery();
    }
    for (const [account, enabledAt] of accounts) {
      if (!this.deps.isValidAccount(account)) throw new Error("invalid notification account");
      store.upsertAccount(account, enabledAt);
      if (!this.subscriptions.has(account) && this.source) {
        this.subscriptions.set(
          account,
          this.source.subscribe(
            account,
            (fills) => this.receive(fills),
            () => {
              store.requireRecovery(account);
              this.subscriptions.get(account)?.();
              this.subscriptions.delete(account);
              this.reportFailure("stream_subscription_failed");
            },
          ),
        );
      }
      const progress = store.progress(account);
      if (progress.recovery_needed && this.source) {
        try {
          await this.source.recover(
            account,
            Math.max(
              enabledAt,
              now - NOTICE_TTL_MS,
              progress.recovered_until - RECOVERY_OVERLAP_MS,
            ),
            now,
            (fills) => this.receive(fills),
          );
          store.markRecovered(account, now, progress.recovery_needed);
        } catch {
          this.reportFailure("recovery_failed");
        }
      }
    }
    if (store.recoveringCount() === 0) store.clearLastError();
    store.exportDue(
      this.deps.sink(),
      new Map(Array.from(owners, ([account, owner]) => [account, owner.userId])),
      this.deps.now(),
    );
    const outboxDue = await this.deps.deliver();
    if (accounts.size === 0) this.closeSource();
    const windowDue = store.nextWindowDue();
    const next =
      windowDue === null || outboxDue === null
        ? (windowDue ?? outboxDue)
        : Math.min(windowDue, outboxDue);
    if (accounts.size || next !== null) {
      const at = this.deps.now();
      await alarms.setAlarm(
        Math.max(at + MIN_ALARM_DELAY_MS, Math.min(next ?? Infinity, at + HEARTBEAT_MS)),
      );
    } else await alarms.deleteAlarm();
  }

  private closeSource(): void {
    this.source?.close();
    this.source = undefined;
    this.subscriptions.clear();
  }

  private receive(fills: NotificationFill[]): void {
    this.deps.store.record(fills, this.deps.now());
    this.deps.waitUntil(this.scheduleWindow().catch(() => this.reportFailure("alarm_failed")));
  }

  private async scheduleWindow(): Promise<void> {
    const due = this.deps.store.nextWindowDue();
    if (due === null) return;
    const current = await this.deps.alarms.getAlarm();
    if (current === null || current > due)
      await this.deps.alarms.setAlarm(Math.max(this.deps.now() + MIN_ALARM_DELAY_MS, due));
  }

  private reportFailure(reason: string): void {
    this.deps.store.setLastError(reason);
    this.deps.log("notification_stream", { reason });
  }
}
