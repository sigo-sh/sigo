// `@sigla/notifications/server`：Worker 壳消费的门（用例、仓储工厂、DO 用的 fills 流）。React-free。
// 推送意图的形状走 `/contract`。

export {
  isConversationalPushKind,
  isoAt,
  MAX_ACCOUNTS_PER_DEVICE,
  MAX_DEVICES_PER_ACCOUNT,
  MAX_FILLS_ACCOUNTS,
  NOTICE_TTL_MS,
  NOTICE_WINDOW_MS,
  PUSH_KINDS,
  pushCapacityViolation,
  pushKind,
  pushKindRegistry,
  pushLaneOf,
} from "./domain/pushKinds";
export type {
  ConversationalPushKind,
  PushCapacityLimit,
  PushKind,
  PushKindRegistry,
  PushLane,
} from "./domain/pushKinds";
export { expoToken, localeSchema } from "./domain/subscriptions";
export type {
  ConversationDevice,
  DeviceUpdateInput,
  OpenSubscriptionInput,
  PushDevice,
  PushTarget,
} from "./domain/subscriptions";
export { hashSecret, matchesSecret, randomSecret } from "./domain/managementCredential";
export { PUSH_OPEN_TARGET } from "./domain/pushMessages";
export type { ExpoMessage, PushDelivery } from "./domain/pushMessages";
export { renderPush } from "./domain/notificationText";
export type { PushContent } from "./domain/notificationText";
export type { NotificationFill } from "./domain/fillWindows";

export { NotificationError } from "./application/notificationError";
export { availableKinds, createNotifications } from "./application/notifications";
export type { Notifications, NotificationsDeps } from "./application/notifications";
export type {
  OpenedSubscription,
  SubscriptionHandle,
  Subscriptions,
  SubscriptionStatus,
} from "./application/subscriptions";
export type {
  BatchHooks,
  ConsumerFailure,
  Delivery,
  DeliveryOutcome,
  EnvelopeParser,
} from "./application/delivery";
export type {
  ConversationPushSource,
  DmPushTarget,
  ExpoPushGateway,
  ExpoReceipt,
  ExpoSendResult,
  FillStreamControl,
  GroupDigestPushTarget,
  GroupPushTarget,
  InstallationLogin,
  NotificationFeatures,
  NotificationStore,
  NotificationUsers,
  PushUserCard,
} from "./application/ports";
export { FillStream, loadFillOwners } from "./application/fillStream";
export type {
  FillIntentSink,
  FillOwners,
  FillSource,
  FillStreamDeps,
  FillStreamStore,
} from "./application/fillStream";

export { createD1NotificationStore } from "./infrastructure/d1/d1NotificationStore";
export type {
  NotificationD1Session,
  NotificationD1Statement,
} from "./infrastructure/d1/d1NotificationStore";
export { createExpoPushGateway } from "./infrastructure/expo/expoPush";
export {
  HlNotificationSource,
  normalizeNotificationFill,
  recoverNotificationFills,
} from "./infrastructure/hl/fillSource";
export {
  createFillStreamStore,
  exportNotificationWindows,
  initializeFillWindows,
  recordNotificationFills,
} from "./infrastructure/sqlite/fillWindowStore";
export type { FillSql, FillStreamStorage } from "./infrastructure/sqlite/fillWindowStore";
