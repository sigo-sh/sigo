// `@sigla/trade-execution/testing`：测试摆设（不进运行时产物）。HL 的 `/info` + `/exchange` 预录替身（workers 池的出站 fetch 落到它）、
// 写管线主缝的内存 HL、手机签名替身与委托服务主缝夹具。

export {
  FAKE_EXCHANGE_AGENT_LIMIT_MARK,
  FAKE_HL_EXCHANGE_URL,
  FAKE_HL_INFO_URL,
  FAKE_HL_NOW,
  FAKE_HL_TESTNET_EXCHANGE_URL,
  FAKE_HL_TESTNET_INFO_URL,
  FAKE_HL_USER,
  handleFakeHyperliquidRequest,
  RECORDED_HL_INFO,
} from "./testing/fakeHyperliquid";
export {
  FAKE_MASTER_ADDRESS,
  FAKE_MASTER_PRIVATE_KEY,
  signAgentApprovalForTest,
} from "./testing/agentApprovalSigner";
export type { SignedAgentApprovalBody } from "./testing/agentApprovalSigner";
export { FakeHl, statuses } from "./testing/fakeHl";
export {
  activated,
  ATTESTATION_KEY,
  DELEGATE_ADDRESS,
  DELEGATE_KEY,
  FakeGateway,
  harness as delegationHarness,
  issued,
  KEK_SECRET,
  OWNER as DELEGATION_OWNER,
  signAndSubmit,
} from "./testing/delegationHarness";
export type { DelegationHarness, DelegationHarnessDb } from "./testing/delegationHarness";
export { createTestTradeExecutionRuntime } from "./testing/createTestTradeExecutionRuntime";
