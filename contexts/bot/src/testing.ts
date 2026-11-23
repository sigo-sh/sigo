export {
  createFakeWebSearch,
  FAKE_EXA_KEY,
  FAKE_INJECTION,
  FAKE_TAVILY_KEY,
  handleFakeWebSearchRequest,
} from "./testing/fakeWebSearch";
export type { FakeWebSearch, FakeWebSearchRequest } from "./testing/fakeWebSearch";
// 长对话 eval 骨架（SIGLA-2004，ADR-0242「验收」）：一年合成线程、摘要替身场景、请求体度量与探针。
export {
  DEFAULT_THREAD_START_MS,
  genYearThread,
  loadFillerPool,
} from "./testing/long-thread/genYearThread";
export type {
  FillerPool,
  FillerSegment,
  FillerTurn,
  GenYearThreadOptions,
  PlantRecord,
  PlantTag,
  RunTaint,
  SyntheticRun,
  ThreadItem,
  YearThread,
} from "./testing/long-thread/genYearThread";
// 壳测试的 Bot fake runtime：真 hook 跑在路由表驱动的假 apps/bot 上（SIG-112）。
export {
  createTestBotOwnerSession,
  createTestBotRuntime,
  testBotResponse,
} from "./testing/createTestBotRuntime";
export type {
  TestBotHandler,
  TestBotJson,
  TestBotRequest,
  TestBotRuntime,
  TestBotRuntimeOptions,
} from "./testing/createTestBotRuntime";
