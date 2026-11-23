/**
 * 测试用 Strategy runtime（ADR-0323 §5）：壳测试不再 `vi.mock("@sigla/strategy")`，而是把它绑到 `strategyRuntimeSlot`，
 * 让**真 hook** 跑在假数据上。
 *
 * 换掉的只有 strategy Worker 的 HTTP 客户端（`StrategyRuntime.createApi`）：`api` 里摆的方法按原签名被 hook 调用；
 * 没摆的方法永远不落定（查询停在加载中、写操作不回），测试只摆自己要断言的端点。会话凭据恒为 ok。
 */
import type { StrategyApi } from "../infrastructure/client/strategyApi";
import type {
  StrategyOwnerSession,
  StrategyRuntime,
} from "../infrastructure/client/strategyRuntime";

export interface TestStrategyRuntimeOptions {
  /** strategy Worker HTTP 端点的替身（`StrategyApi` 同签名）；没摆的端点永不落定。 */
  readonly api?: Partial<StrategyApi>;
  /** 默认 `https://strategy.test`。 */
  readonly origin?: string;
}

export function createTestStrategyRuntime(
  options: TestStrategyRuntimeOptions = {},
): StrategyRuntime {
  const stubs = options.api ?? {};
  const pending = () => new Promise<never>(() => undefined);
  const api = new Proxy({} as StrategyApi, {
    get: (_, method: string) => stubs[method as keyof StrategyApi] ?? pending,
  });
  return {
    strategyOrigin: () => options.origin ?? "https://strategy.test",
    readOwnerCredential: () => Promise.resolve({ kind: "ok", accessToken: "test-token" }),
    settleRejectedSession: () => Promise.resolve("cleared"),
    createApi: () => api,
  };
}

/** 已就绪的所有者会话（hook 的 `session` 入参）。 */
export function createTestStrategyOwnerSession(
  overrides: Partial<StrategyOwnerSession> = {},
): StrategyOwnerSession {
  return {
    status: "ready",
    apiOrigin: "https://api.test",
    walletAddress: "0x0000000000000000000000000000000000000001",
    userId: "user-1",
    sessionPresent: true,
    signedOutReason: null,
    revision: 1,
    walletEpoch: 1,
    ...overrides,
  };
}
