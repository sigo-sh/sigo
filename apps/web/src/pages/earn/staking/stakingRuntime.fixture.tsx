// Staking 页测试的 runtime 摆设（ADR-0323 §5）：真 `@sigla/staking` / `@sigla/spot` hook 跑在 fake runtime 上，
// 会话经 `@sigla/account/testing` 的 `TestAccountProvider` 摆，不再 mock 任何包根。
import type { ReactElement, ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { TestAccountProvider } from "@sigla/account/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime, type TestSpotRuntimeOptions } from "@sigla/spot/testing";
import { stakingRuntimeSlot } from "@sigla/staking";
import {
  createTestStakingRuntime,
  type TestStakingRuntime,
  type TestStakingRuntimeOptions,
} from "@sigla/staking/testing";

export interface StakingTestEnvOptions {
  /** 当前 master 地址；null = 访客。 */
  readonly account: Address | null;
  readonly staking?: TestStakingRuntimeOptions;
  readonly spot?: TestSpotRuntimeOptions;
}

export interface StakingTestEnv {
  readonly queryClient: QueryClient;
  readonly staking: TestStakingRuntime;
  /** 把被测树包进 QueryClient + 会话 + runtime registry；同一 env 多次 wrap 共享缓存与 runtime。 */
  readonly wrap: (node: ReactNode, account?: Address | null) => ReactElement;
}

export function createStakingTestEnv(options: StakingTestEnvOptions): StakingTestEnv {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const staking = createTestStakingRuntime(options.staking);
  const spot = createTestSpotRuntime(options.spot);
  return {
    queryClient,
    staking,
    wrap: (node, account = options.account) => (
      <QueryClientProvider client={queryClient}>
        <TestAccountProvider account={account}>
          <RuntimeRegistryProvider
            create={() => [
              bindRuntime(stakingRuntimeSlot, staking),
              bindRuntime(spotRuntimeSlot, spot),
            ]}
          >
            {node}
          </RuntimeRegistryProvider>
        </TestAccountProvider>
      </QueryClientProvider>
    ),
  };
}

/** 可手动落定的 promise：摆「首读进行中」再决定成功 / 失败。 */
export function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
