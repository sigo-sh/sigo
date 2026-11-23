import { setup } from "../../../infrastructure/sqlite/__fixtures__/tradeExecutionDbHarness";
import { harness as harnessOn } from "../../../testing/delegationHarness";
import type { DelegationServiceDeps } from "../DelegationService";

// 本 context 的委托服务主缝：只开 trade-execution 自有表的 node:sqlite 库（`/testing` 门的夹具要调用方给库，免得把 node:sqlite 带进 Worker 测试）。
export {
  activated,
  ATTESTATION_KEY,
  DELEGATE_ADDRESS,
  DELEGATE_KEY,
  FakeGateway,
  issued,
  KEK_SECRET,
  OWNER,
  signAgentApprovalForTest,
  signAndSubmit,
} from "../../../testing/delegationHarness";

export function harness(overrides: Partial<DelegationServiceDeps> = {}) {
  return harnessOn(setup("2026-10-31T00:00:00.000Z"), overrides);
}

export type DelegationHarness = ReturnType<typeof harness>;
