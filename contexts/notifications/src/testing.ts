// `@sigla/notifications/testing`：测试摆设（内存仓储、假 Expo、假 users / 收件箱），不进运行时产物。
export { createMemoryNotificationStore } from "./testing/memoryNotificationStore";
export { createFakeConversations, createFakeExpo, createFakeUsers } from "./testing/fakes";
export type { FakeUser } from "./testing/fakes";
