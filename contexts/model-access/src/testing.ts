// @sigla/bot/testing —— Bot context 测试摆设：各家 provider 的 HTTP 替身（contexts/bot 单测与 apps/bot 的
// workerd 集成测共用；SIGLA-1655「provider 请求在测试里用替身，不打真网」）。
export {
  FAKE_CUSTOM_ENDPOINT_HOSTS,
  FAKE_CUSTOM_MODELS,
  FAKE_CUSTOM_NO_TOOL_MODEL,
  FAKE_GO_ALLOWANCE,
  FAKE_HOSTED_OPENCODE_GO_BASE_URL,
  FAKE_NARRATION,
  FAKE_STREAM_SLOW_DELAY_MS,
  createFakeProviders,
  fakeApiKey,
  fakeProviderHost,
  handleFakeProviderRequest,
} from "./testing/fakeProviders";
export type { FakeProviderRequest, FakeProviders, FakeScenario } from "./testing/fakeProviders";
export { FAKE_SUMMARY_SCENARIOS, FAKE_SUMMARY_TEXT } from "./testing/long-thread/fakeSummary";
export type { FakeSummaryScenario } from "./testing/long-thread/fakeSummary";
export {
  estimateCjkTokens,
  FAKE_PROMPT_TOKENS_PER_ESTIMATE,
  fakePromptTokens,
  measureProviderRequestBody,
} from "./testing/long-thread/requestMeasure";
export type { RequestMeasure } from "./testing/long-thread/requestMeasure";
export {
  FAKE_PROBE_HOST,
  FAKE_PROBE_ORIGIN,
  readProbedRequests,
  releaseFakeGate,
} from "./testing/long-thread/requestProbe";
export type { ProbedRequest } from "./testing/long-thread/requestProbe";
export { SENT_DATE_STAMP_PATTERN as FAKE_PROVIDER_SENT_DATE_STAMP_PATTERN } from "./testing/fakeProviders";
