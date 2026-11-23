/**
 * 本机推送订阅（ADR-0174 2026-10-23 修订）：订阅 = 本设备 × users 的 `user_id` × 种类。
 * 开通时用该账户的 users 会话证明一次，server 回这次订阅专用的管理凭据；之后换 token / 撤订 / 续期只认它。
 * 一台设备可同时挂多个本人账户；切换活跃账户不动订阅，只有移除账户 / 登出才撤订。
 */
/**
 * `sign` = 手机待签请求（ADR-0207 §2）：配对电脑后开通，电脑发起的 master 动作经它送到手机。
 * `dm` / `dm_request` = 私信新消息 / 消息请求（SIGLA-2143）：dm 拿到通知权限即自动开通（默认开），dm_request 默认关。
 */
export type PushKind =
  "fills" | "bot" | "sign" | "dm" | "dm_request" | "group_mention" | "group_reply" | "group_digest";
const PUSH_KINDS: readonly PushKind[] = [
  "fills",
  "bot",
  "sign",
  "dm",
  "dm_request",
  "group_mention",
  "group_reply",
  "group_digest",
];

/**
 * 默认开、会被自动开通的种类：用户在设置里关过就记下，不再自动开（`declined`）。
 * 群里被 @ / 被回复（SIGLA-2293，PRD §F）与私信同口径：拿到通知权限即开，真推不推由群的通知级别决定。
 */
export type AutoPushKind = "dm" | "group_mention" | "group_reply" | "group_digest";
export const AUTO_PUSH_KINDS: readonly AutoPushKind[] = [
  "dm",
  "group_mention",
  "group_reply",
  "group_digest",
];

export function isAutoPushKind(kind: PushKind): kind is AutoPushKind {
  return (AUTO_PUSH_KINDS as readonly PushKind[]).includes(kind);
}

export interface PushSubscriptionRecord {
  subscriptionId: string;
  kind: PushKind;
  userId: string;
  /** 小写主钱包地址：移除账户按它找本机订阅；不发给 server。 */
  walletAddress: string;
  /** 开通时会话所属的 API origin；管理请求只发回这里。 */
  apiOrigin: string;
  managementSecret: string;
  /** 本安装在 server 上登记的 Expo token / locale（与本机当前值不同即需同步）。 */
  token: string;
  locale: string;
}
export interface PushRevocation {
  subscriptionId: string;
  apiOrigin: string;
  managementSecret: string;
}
export interface InstallationSnapshot {
  loaded: boolean;
  installationId: string;
  subscriptions: readonly PushSubscriptionRecord[];
  revocations: readonly PushRevocation[];
  /** 用户手动关掉过的自动开通种类：`<小写钱包>:<种类>`。 */
  declined: readonly string[];
}
export interface InstallationStorage {
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
  installationId(): Promise<string>;
}
const empty = {
  loaded: false,
  installationId: "",
  subscriptions: [],
  revocations: [],
  declined: [],
} satisfies InstallationSnapshot;

export const declinedKey = (walletAddress: string, kind: AutoPushKind) =>
  `${walletAddress.toLowerCase()}:${kind}`;

export const SUBSCRIPTION_ID_PATTERN = /^[a-f0-9-]{36}$/;
export const MANAGEMENT_SECRET_PATTERN = /^[a-f0-9]{64}$/;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function validRevocation(value: unknown): value is PushRevocation {
  return (
    record(value) &&
    typeof value.subscriptionId === "string" &&
    SUBSCRIPTION_ID_PATTERN.test(value.subscriptionId) &&
    typeof value.apiOrigin === "string" &&
    /^https?:\/\//.test(value.apiOrigin) &&
    typeof value.managementSecret === "string" &&
    MANAGEMENT_SECRET_PATTERN.test(value.managementSecret)
  );
}
function validSubscription(value: unknown): value is PushSubscriptionRecord {
  return (
    validRevocation(value) &&
    record(value) &&
    PUSH_KINDS.includes(value.kind as PushKind) &&
    typeof value.userId === "string" &&
    typeof value.walletAddress === "string" &&
    /^0x[0-9a-f]{40}$/.test(value.walletAddress) &&
    typeof value.token === "string" &&
    typeof value.locale === "string"
  );
}
function revocation(item: PushSubscriptionRecord): PushRevocation {
  return {
    subscriptionId: item.subscriptionId,
    apiOrigin: item.apiOrigin,
    managementSecret: item.managementSecret,
  };
}
const sameSlot = (a: PushSubscriptionRecord, b: PushSubscriptionRecord) =>
  a.apiOrigin === b.apiOrigin && a.userId === b.userId && a.kind === b.kind;

/** 凭据只落 Keychain；所有写入串行，退出不等网络也不会丢撤订任务。 */
export class NotificationInstallation {
  private snapshot: InstallationSnapshot = empty;
  private readonly listeners = new Set<() => void>();
  private writes: Promise<void> = Promise.resolve();
  private loading: Promise<void> | undefined;
  constructor(privateStorage: InstallationStorage) {
    this.storage = privateStorage;
  }
  private readonly storage: InstallationStorage;
  getSnapshot = (): InstallationSnapshot => this.snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  load(): Promise<void> {
    this.loading ??= this.hydrate().catch((error: unknown) => {
      this.loading = undefined;
      throw error;
    });
    return this.loading;
  }
  private async hydrate(): Promise<void> {
    const installationId = await this.storage.installationId();
    const raw = await this.storage.read();
    let saved: unknown = null;
    if (raw !== null) saved = JSON.parse(raw);
    // pilot 时代的 `binding` 形状不认：那套绑定已随 0001 重写在 server 上消失，直接丢弃。
    const subscriptions =
      record(saved) && Array.isArray(saved.subscriptions)
        ? saved.subscriptions.filter(validSubscription)
        : [];
    const revocations =
      record(saved) && Array.isArray(saved.revocations)
        ? saved.revocations.filter(validRevocation)
        : [];
    const declined =
      record(saved) && Array.isArray(saved.declined)
        ? saved.declined.filter((item): item is string => typeof item === "string")
        : [];
    // KV 在重装后消失、Keychain 可能保留：旧安装的订阅只撤不用，绝不自动重新开启。
    const sameInstall = record(saved) && saved.installationId === installationId;
    await this.publish({
      loaded: true,
      installationId,
      subscriptions: sameInstall ? subscriptions : [],
      revocations: [...revocations, ...(sameInstall ? [] : subscriptions.map(revocation))],
      declined,
    });
  }
  /** 新开通（或同槽位换发）：旧凭据进撤订队列——server 侧已随换发作废，撤一次只是幂等收尾。 */
  async add(next: PushSubscriptionRecord): Promise<void> {
    await this.load();
    const replaced = this.snapshot.subscriptions.filter((item) => sameSlot(item, next));
    await this.publish({
      ...this.snapshot,
      subscriptions: [...this.snapshot.subscriptions.filter((item) => !sameSlot(item, next)), next],
      revocations: [...this.snapshot.revocations, ...replaced.map(revocation)],
    });
  }
  /** 本机停用并排队撤订（先落盘，再由 flush 联网撤）。 */
  async remove(predicate: (item: PushSubscriptionRecord) => boolean): Promise<number> {
    await this.load();
    const removed = this.snapshot.subscriptions.filter(predicate);
    if (removed.length === 0) return 0;
    await this.publish({
      ...this.snapshot,
      subscriptions: this.snapshot.subscriptions.filter((item) => !predicate(item)),
      revocations: [...this.snapshot.revocations, ...removed.map(revocation)],
    });
    return removed.length;
  }
  /** server 说这条订阅已不存在 / 已撤销：本机直接忘掉，不再排撤订。 */
  async forget(subscriptionId: string): Promise<void> {
    await this.publish({
      ...this.snapshot,
      subscriptions: this.snapshot.subscriptions.filter(
        (item) => item.subscriptionId !== subscriptionId,
      ),
    });
  }
  /** 设备级同步成功：该 origin 下所有订阅共享同一台设备行。 */
  async deviceSynced(apiOrigin: string, token: string, locale: string): Promise<void> {
    await this.publish({
      ...this.snapshot,
      subscriptions: this.snapshot.subscriptions.map((item) =>
        item.apiOrigin === apiOrigin ? { ...item, token, locale } : item,
      ),
    });
  }
  /** 用户在设置里关 / 开了一个自动开通种类：关 = 记下不再自动开；开 = 清掉记录。 */
  async setDeclined(walletAddress: string, kind: AutoPushKind, declined: boolean): Promise<void> {
    await this.load();
    const key = declinedKey(walletAddress, kind);
    const rest = this.snapshot.declined.filter((item) => item !== key);
    if (rest.length === this.snapshot.declined.length && !declined) return;
    await this.publish({ ...this.snapshot, declined: declined ? [...rest, key] : rest });
  }
  async acknowledgeRevocation(subscriptionId: string): Promise<void> {
    await this.publish({
      ...this.snapshot,
      revocations: this.snapshot.revocations.filter(
        (item) => item.subscriptionId !== subscriptionId,
      ),
    });
  }
  private async publish(next: InstallationSnapshot): Promise<void> {
    this.snapshot = next;
    for (const listener of this.listeners) listener();
    const serialized = JSON.stringify({
      installationId: next.installationId,
      subscriptions: next.subscriptions,
      revocations: next.revocations,
      declined: next.declined,
    });
    const write = this.writes.catch(() => undefined).then(() => this.storage.write(serialized));
    this.writes = write;
    await write;
  }
}

export class NotificationSetupError extends Error {
  readonly kind: "permission" | "session";
  constructor(kind: NotificationSetupError["kind"]) {
    super(`notification-${kind}-required`);
    this.kind = kind;
  }
}
