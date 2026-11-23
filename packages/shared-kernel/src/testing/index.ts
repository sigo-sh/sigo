/**
 * @sigla/shared-kernel/testing — 平台中立测试替身出口（子路径，仅测试引用，不进生产 bundle）。
 *
 * 分层 test-kit 的共享底座（ADR-0051）：wire/transport 级替身放这里，各 context 的
 * entity 工厂放各自 `@sigla/<context>/testing`（守 shared-kernel ← context 依赖方向）。
 */
export {
  FakeSubscriptionClient,
  channelKey,
  connectionTerminatedError,
  resubscribeTimeoutError,
} from "./FakeSubscriptionClient";
export { FakeHlBookSource } from "./FakeHlBookSource";
export type { FakeHlBookRetention } from "./FakeHlBookSource";
export { MemoryHlBookGroupingPreferenceStore } from "./MemoryHlBookGroupingPreferenceStore";
export { recoverL1ActionSigner } from "./recoverL1ActionSigner";
export { createTestPlatformRuntime, TEST_PLATFORM_NOW_MS } from "./createTestPlatformRuntime";
export type { TestPlatformRuntime } from "./createTestPlatformRuntime";
/** `SharedInfoTransport` 1 s 去重宽限是模块级状态：用例间换了 `/info` 应答时先复位，免得读到上一例的应答。 */
export { resetSharedInfoTransportForTests } from "../hl-acl/SharedInfoTransport";
