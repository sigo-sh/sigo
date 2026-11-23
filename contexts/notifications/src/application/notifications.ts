import { PUSH_KINDS, pushLaneOf, type PushKind } from "../domain/pushKinds";
import { createDelivery } from "./delivery";
import type {
  ConversationPushSource,
  ExpoPushGateway,
  FillStreamControl,
  NotificationFeatures,
  NotificationStore,
  NotificationUsers,
} from "./ports";
import { createSubscriptions } from "./subscriptions";

/** 每种推送此刻能不能开通（`/capabilities`）：fills 看数据源，会话车道看收件箱，其余看推送栈整体。 */
export function availableKinds(features: NotificationFeatures): Record<PushKind, boolean> {
  return Object.fromEntries(
    PUSH_KINDS.map((kind) => [
      kind,
      kind === "fills"
        ? features.fills
        : pushLaneOf(kind) === "social"
          ? features.conversations
          : features.enabled,
    ]),
  ) as Record<PushKind, boolean>;
}

export interface NotificationsDeps {
  readonly features: NotificationFeatures;
  /** NOTIFICATION_DB 仓储，按调用现取：库未绑定时壳在这里显式失败（ADR-0330 §7：fail-closed，不静默降级）。 */
  readonly store: () => NotificationStore;
  readonly users: NotificationUsers;
  readonly conversations: ConversationPushSource | null;
  readonly expo: ExpoPushGateway;
  readonly fillStream: FillStreamControl | null;
  readonly newId?: () => string;
  readonly log?: (event: string, fields?: Record<string, unknown>) => void;
}

/** 推送域的用例入口：订阅与设备、意图受理与投递、回执与维护。壳每请求 / 每批次 / 每次 cron 装一份。 */
export function createNotifications(deps: NotificationsDeps) {
  const log =
    deps.log ??
    ((event: string, fields?: Record<string, unknown>) =>
      console.warn(JSON.stringify({ event, ...fields })));
  const subscriptions = createSubscriptions({
    features: deps.features,
    store: deps.store,
    users: deps.users,
    fillStream: deps.fillStream,
    newId: deps.newId ?? (() => crypto.randomUUID()),
    log,
  });
  const delivery = createDelivery({
    features: deps.features,
    store: deps.store,
    users: deps.users,
    conversations: deps.conversations,
    expo: deps.expo,
    subscriptions,
    fillStream: deps.fillStream,
    log,
  });
  return { features: deps.features, subscriptions, delivery };
}
export type Notifications = ReturnType<typeof createNotifications>;
