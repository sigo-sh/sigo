// @sigla/social/testing —— 社交 context 测试摆设：内存假 SocialDirectConversation DO（真 schema + 真同步判定，假传输）。
// 连接器契约测试与将来壳的集成测试共用；不打真网、不建真 DO。
export { createFakeChannelSync } from "./testing/fakeChannelSync";
export type { FakeChannelSync } from "./testing/fakeChannelSync";
export { createNodeSqliteStorage } from "./testing/nodeSqliteStorage";
export { createFakeDirectConversation } from "./testing/fakeDirectConversation";
export type { FakeDirectConversation } from "./testing/fakeDirectConversation";
export { createFakeSocialStanding } from "./testing/fakeSocialStanding";
export type { FakeSocialStanding, FakeSocialStandingOptions } from "./testing/fakeSocialStanding";
export { createFakeGroupHost } from "./testing/fakeGroupHost";
export type { FakeGroupHost, FakeGroupHostCall } from "./testing/fakeGroupHost";
export { createFakeGroupInviteIndex } from "./testing/fakeGroupInviteIndex";
export type { FakeGroupInviteIndex } from "./testing/fakeGroupInviteIndex";
export {
  createFakeContentReports,
  createFakeModerationAppeals,
  createFakeReportNotifier,
} from "./testing/fakeModerationStores";
export type {
  FakeContentReports,
  FakeModerationAppeals,
  FakeReportNotifier,
} from "./testing/fakeModerationStores";
export { createFakeDmEntry } from "./testing/fakeDmEntry";
export type { FakeDmEntry } from "./testing/fakeDmEntry";
// 壳测试的 Social fake runtime：真 hook 跑在假私信 / 群聊传输端口上（SIG-112）。
export {
  createTestSocialRuntime,
  testDmOpenFailure,
  testGroupHttpFailure,
} from "./testing/createTestSocialRuntime";
export type { TestSocialRuntimeOptions } from "./testing/createTestSocialRuntime";
