import { ApiConfig } from "../api/ApiConfig";
import { createTransactionExpiry, type TransactionExpiry } from "../hl-acl/transactionExpiry";
import { NetworkConfig } from "../network/NetworkConfig";

/** 测试平台运行时的固定时钟（ms epoch）：`expiresAfter()` 恒为它 + 15s，断言可写死。 */
export const TEST_PLATFORM_NOW_MS = 1_700_000_000_000;

/**
 * 与 `@sigla/runtime-registry` 的 `PlatformRuntime` 同形（结构类型）。这里不 import 它：
 * runtime-registry 已 `import type` 本包，反过来引会成环。
 */
export interface TestPlatformRuntime {
  readonly network: NetworkConfig;
  readonly transactionExpiry: TransactionExpiry;
  readonly api: ApiConfig;
}

/**
 * 测试用平台运行时（ADR-0323 §3）：不碰 storage 的 testnet `NetworkConfig` + 固定时钟的
 * `TransactionExpiry` + 未注入 origin（同源）的 `ApiConfig`。jsdom 里要绝对 URL 的测试传
 * `{ api: new ApiConfig("https://api.test") }`，不再改进程级单例。各 context 的测试 provider 用它绑 `platformRuntimeSlot`；要换哪样就传哪样。
 */
export function createTestPlatformRuntime(
  overrides: Partial<TestPlatformRuntime> = {},
): TestPlatformRuntime {
  return {
    network: overrides.network ?? createTestNetworkConfig(),
    transactionExpiry:
      overrides.transactionExpiry ?? createTransactionExpiry(() => TEST_PLATFORM_NOW_MS),
    api: overrides.api ?? new ApiConfig(),
  };
}

function createTestNetworkConfig(): NetworkConfig {
  const network = new NetworkConfig(null);
  // 锁定而非播种：测试里任何 `switchNetwork` 都不该把网络带离 testnet。
  network.lockNetwork("testnet");
  return network;
}
