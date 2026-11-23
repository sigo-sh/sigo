import { hashSecret, matchesSecret, randomSecret } from "../domain/managementCredential";
import {
  isoAt,
  MAX_FILLS_ACCOUNTS,
  pushKindRegistry,
  type ConversationalPushKind,
} from "../domain/pushKinds";
import {
  deviceUpdateSchema,
  opaqueId,
  openSubscriptionSchema,
  type DeviceUpdateInput,
  type OpenSubscriptionInput,
  type PushSubscription,
} from "../domain/subscriptions";
import { NotificationError } from "./notificationError";
import type {
  FillStreamControl,
  NotificationFeatures,
  NotificationStore,
  NotificationUsers,
} from "./ports";

export interface SubscriptionDeps {
  readonly features: NotificationFeatures;
  /** 仓储按调用现取（库未绑定 = 壳在这里抛 503）。 */
  readonly store: () => NotificationStore;
  readonly users: NotificationUsers;
  readonly fillStream: FillStreamControl | null;
  readonly newId: () => string;
  readonly log: (event: string) => void;
}

export interface OpenedSubscription {
  subscriptionId: string;
  kind: PushSubscription["kind"];
  /** 这次订阅专用的管理凭据：只在开通响应里出现一次，server 只存哈希。 */
  managementSecret: string;
}

/** 管理凭据验过的订阅句柄：壳只能拿它回传给用例，行字段（列名、哈希、设备）不外露。 */
export interface SubscriptionHandle {
  readonly subscriptionId: string;
  readonly kind: PushSubscription["kind"];
}

/** `GET /subscriptions/:id` 的响应体。 */
export interface SubscriptionStatus {
  subscriptionId: string;
  kind: PushSubscription["kind"];
  active: boolean;
  listening?: boolean;
}

/** 句柄 → 行：行只在用例内部流转。模块级：壳每次请求新建用例实例，句柄跨实例也要认。 */
const rows = new WeakMap<SubscriptionHandle, PushSubscription>();
function rowOf(handle: SubscriptionHandle): PushSubscription {
  const row = rows.get(handle);
  if (!row) throw new Error("UNKNOWN_SUBSCRIPTION_HANDLE");
  return row;
}

const INVALID_REQUEST = "invalid notification request";

/** 请求边界解析：失败统一成 400，不让 zod 的错误类型漏给壳。 */
function parseRequest<T>(parse: (input: unknown) => T, input: unknown): T {
  try {
    return parse(input);
  } catch {
    throw new NotificationError(400, INVALID_REQUEST);
  }
}

/** 订阅与设备的用例（ADR-0174 修订）：开通验一次 users 会话，之后只认管理凭据。 */
export function createSubscriptions(deps: SubscriptionDeps) {
  const { features, users } = deps;

  /**
   * 开通 = 用当前账户的 users 会话证明一次归属。会话只在这里用：之后换 token / 撤订 / 续期都只认回给设备的管理凭据，
   * 会话过期或被撤销不影响投递。同一设备 × 账户 × 种类再开通 = 换发凭据。
   */
  async function open(
    input: OpenSubscriptionInput,
    bearer: string | undefined,
    now: number,
  ): Promise<OpenedSubscription> {
    if (!features.enabled) throw new NotificationError(503, "notifications unavailable");
    if (input.kind === "fills" && !features.fills)
      throw new NotificationError(409, "kind unavailable");
    if ((input.kind === "dm" || input.kind === "dm_request") && !features.conversations)
      throw new NotificationError(409, "kind unavailable");
    const session = bearer ? await users.verifySession(bearer, now) : null;
    if (!session) throw new NotificationError(401, "session invalid");
    const login = session.sessionId
      ? await users.sessionLogin(session.userId, session.sessionId)
      : null;
    const loginStillCurrent = () =>
      users.loginCurrent(
        session.userId,
        input.installationId,
        login?.device_id ?? null,
        login?.generation ?? null,
      );
    if ((login && login.installation_id !== input.installationId) || !(await loginStillCurrent()))
      throw new NotificationError(409, "device enrollment required");
    const store = deps.store();
    // 库里没登记的种类（迁移未到位）给可读的拒绝，不让 FK 错误冒成 503。
    if (!(await pushKindRegistry(() => store.registeredKinds()).has(input.kind)))
      throw new NotificationError(409, "kind unavailable");
    const at = isoAt(now);
    const device = await store.deviceByInstallation(input.installationId);
    // 已有订阅的设备换 token 只认管理凭据：否则知道 installationId 的人能把别人的推送改投到自己手机。
    if (
      device &&
      device.expo_token !== input.token &&
      (await store.deviceHasActiveSubscription(device.device_id))
    )
      throw new NotificationError(409, "device token update required");
    // 新安装还没有设备行：用一个不会撞上的占位 ID 做「其他设备」判定。
    const currentDeviceId = device?.device_id ?? "";
    if (!(await store.tokenClaimable(input.token, currentDeviceId, session.userId)))
      throw new NotificationError(409, "token in use");
    if (input.kind === "fills") {
      // 应用层先给出可读的拒绝；并发下的最终裁决仍在仓储（D1 触发器，同口径：只数未失效设备）。
      const usage = await store.fillsUsage(session.userId);
      if (!usage.mine && usage.total >= MAX_FILLS_ACCOUNTS)
        throw new NotificationError(409, "capacity reached");
    }
    const subscriptionId = deps.newId();
    const managementSecret = randomSecret();
    const outcome = await store.openSubscription({
      subscriptionId,
      userId: session.userId,
      installationId: input.installationId,
      token: input.token,
      platform: input.platform,
      locale: input.locale,
      kind: input.kind,
      managementHash: await hashSecret(managementSecret),
      loginDeviceId: login?.device_id ?? null,
      loginGeneration: login?.generation ?? null,
      currentDeviceId,
      at,
    });
    // 容量 / 唯一约束拒绝会让整笔回滚（含换发前的撤销）。
    if (outcome === "capacity") throw new NotificationError(409, "capacity reached");
    if (outcome === "conflict") throw new NotificationError(409, "registration superseded");
    if (!(await store.subscriptionActiveRow(subscriptionId)))
      throw new NotificationError(409, "registration superseded");
    if (!(await loginStillCurrent())) {
      await store.revokeSubscription(subscriptionId, at);
      throw new NotificationError(409, "registration superseded");
    }
    return { subscriptionId, kind: input.kind, managementSecret };
  }

  /** 请求入口：收未解析的 body，解析失败 400；fills 订阅集合变了经 `defer` 挂后台对齐数据源。 */
  async function openRequest(
    body: unknown,
    bearer: string | undefined,
    now: number,
    defer: (task: Promise<void>) => void,
  ): Promise<OpenedSubscription> {
    const input = parseRequest((value) => openSubscriptionSchema.parse(value), body);
    const opened = await open(input, bearer, now);
    if (opened.kind === "fills") defer(syncFillStream());
    return opened;
  }

  /** 路径参数里的订阅 ID（限流 key 用）；非法 400。 */
  function parseSubscriptionId(raw: unknown): string {
    return parseRequest((value) => opaqueId.parse(value), raw);
  }

  /** 管理凭据只证明「这一条订阅」；找不到 = 404，凭据不符 = 401。 */
  async function authenticate(
    subscriptionId: string,
    secret: string | undefined,
  ): Promise<SubscriptionHandle> {
    const subscription = await deps.store().subscription(subscriptionId);
    if (!subscription) throw new NotificationError(404, "subscription not found");
    if (!(await matchesSecret(secret, subscription.management_hash)))
      throw new NotificationError(401, "invalid subscription credential");
    const handle: SubscriptionHandle = {
      subscriptionId: subscription.subscription_id,
      kind: subscription.kind,
    };
    rows.set(handle, subscription);
    return handle;
  }

  /** 订阅详情：fills 订阅在活跃时附带数据源是否在听。 */
  async function status(handle: SubscriptionHandle): Promise<SubscriptionStatus> {
    const isActive = await active(handle);
    const listening = isActive && handle.kind === "fills" ? await fillStreamListening() : null;
    return {
      subscriptionId: handle.subscriptionId,
      kind: handle.kind,
      active: isActive,
      ...(listening === null ? {} : { listening }),
    };
  }

  /** 换 Expo token / 同步 locale：作用于订阅所在设备（同设备的其他账户订阅一起受益）。 */
  async function updateDevice(
    handle: SubscriptionHandle,
    body: unknown,
    now: number,
  ): Promise<{ subscriptionId: string; active: true }> {
    const subscription = rowOf(handle);
    const input: DeviceUpdateInput = parseRequest((value) => deviceUpdateSchema.parse(value), body);
    if (subscription.revoked_at !== null) throw new NotificationError(409, "subscription revoked");
    const store = deps.store();
    if (
      input.token !== undefined &&
      !(await store.tokenClaimable(input.token, subscription.device_id, subscription.user_id))
    )
      throw new NotificationError(409, "token in use");
    const outcome = await store.updateDevice({
      deviceId: subscription.device_id,
      userId: subscription.user_id,
      ...(input.token === undefined ? {} : { token: input.token }),
      ...(input.locale === undefined ? {} : { locale: input.locale }),
      at: isoAt(now),
    });
    if (outcome !== "ok") throw new NotificationError(409, "token in use");
    return { subscriptionId: handle.subscriptionId, active: true };
  }

  /** 续期 = 换发管理凭据（旧凭据立即失效）。 */
  async function rotateCredential(
    handle: SubscriptionHandle,
  ): Promise<{ subscriptionId: string; managementSecret: string }> {
    const subscription = rowOf(handle);
    if (subscription.revoked_at !== null) throw new NotificationError(409, "subscription revoked");
    const secret = randomSecret();
    const rotated = await deps
      .store()
      .rotateCredential(
        subscription.subscription_id,
        subscription.management_hash,
        await hashSecret(secret),
      );
    if (!rotated) throw new NotificationError(409, "subscription changed");
    return { subscriptionId: handle.subscriptionId, managementSecret: secret };
  }

  /** 撤订幂等：已撤销的再撤一次仍是成功。 */
  async function revoke(
    handle: SubscriptionHandle,
    now: number,
    defer: (task: Promise<void>) => void,
  ): Promise<void> {
    await deps.store().revokeSubscription(handle.subscriptionId, isoAt(now));
    if (handle.kind === "fills") defer(syncFillStream());
  }

  /** 远程退出只结束目标安装上当前用户的订阅，不影响该设备的其他用户。 */
  async function revokeUserDevice(
    userId: string,
    installationId: string,
    generation: number,
    at: string,
  ): Promise<void> {
    await deps.store().revokeInstallationSubscriptions({ userId, installationId, generation, at });
    await syncFillStream();
  }

  async function active(handle: SubscriptionHandle): Promise<boolean> {
    const subscription = rowOf(handle);
    if (subscription.revoked_at !== null) return false;
    const device = await deps.store().device(subscription.device_id);
    return (
      device !== null &&
      device.disabled_at === null &&
      (await users.loginCurrent(
        subscription.user_id,
        device.installation_id,
        subscription.login_device_id,
        subscription.login_generation,
      ))
    );
  }

  /**
   * 本账户在仍有效设备上的活跃 `bot` 订阅数（bot 休眠判定用，SIGLA-1664）：与投递同一口径。
   * 推送栈没开时抛错——调用方据此不判休眠，而不是当成 0。跨 RPC 边界只抛普通 Error。
   */
  async function countActiveBotSubscriptions(userId: string): Promise<number> {
    if (!features.enabled) throw new Error("NOTIFICATIONS_UNAVAILABLE");
    return deps.store().countActiveSubscriptions(userId, "bot");
  }

  /** fills 订阅集合变了就让数据源重新对齐（调用方挂 waitUntil）；失败由 scheduled 补扫。 */
  async function syncFillStream(): Promise<void> {
    try {
      await deps.fillStream?.sync();
    } catch {
      deps.log("notification_stream_wake_failed");
    }
  }

  /** fills 订阅的数据源是否在听（订阅详情的 `listening`）。 */
  async function fillStreamListening(): Promise<boolean | null> {
    if (!deps.fillStream) return null;
    const health = await deps.fillStream.status();
    return health.connection === "online" && health.error === null;
  }

  /** 该账户在未失效设备上是否开着这个会话型种类（私信只看登录仍有效的 dm 设备）。 */
  async function hasConversationSubscription(
    userId: string,
    kind: ConversationalPushKind,
  ): Promise<boolean> {
    const store = deps.store();
    if (kind === "dm") {
      for (const device of await store.dmDevices(userId))
        if (
          await users.loginCurrent(
            userId,
            device.installation_id,
            device.login_device_id,
            device.login_generation,
          )
        )
          return true;
      return false;
    }
    return (await store.countActiveSubscriptions(userId, kind)) > 0;
  }

  return {
    open,
    openRequest,
    parseSubscriptionId,
    authenticate,
    status,
    updateDevice,
    rotateCredential,
    revoke,
    revokeUserDevice,
    active,
    countActiveBotSubscriptions,
    hasConversationSubscription,
  };
}
export type Subscriptions = ReturnType<typeof createSubscriptions>;
