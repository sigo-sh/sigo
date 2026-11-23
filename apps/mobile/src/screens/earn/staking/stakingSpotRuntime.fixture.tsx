// Staking 屏测试的 runtime 摆设（ADR-0323 §5，不再 mock `@sigla/staking` / `@sigla/spot` / `@sigla/account` 包根）：
// 真 staking hook 跑在 fake staking runtime 上；真 `useHyperEvmGasBalance` / `useRefreshSpotAccount` 跑在
// fake spot runtime 上（spot HYPE 可动用额 = HYPE 余额 total，hold 0）；会话经 `TestAccountProvider` 摆。
import type { ReactElement, ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { TestAccountProvider } from "@sigla/account/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { spotRuntimeSlot, type SpotTokenMetadata } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";
import { stakingRuntimeSlot } from "@sigla/staking";
import { createTestStakingRuntime, type TestStakingRuntimeOptions } from "@sigla/staking/testing";

/** HyperEVM gas token（HYPE）：`isHyperEvmNative` 让 token 目录定位到它。 */
const HYPE_TOKEN: SpotTokenMetadata = {
  name: "HYPE",
  displayName: "HYPE",
  index: 150,
  tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
  szDecimals: 2,
  weiDecimals: 8,
  evmContract: null,
  isHyperEvmNative: true,
};

export interface StakingSpotOptions {
  /** spot HYPE 可动用额；`null` = spot 元数据里没有 gas token（hook 回 null，即「未到」）。 */
  readonly hype?: string | null;
  /** 写后回读的替身实现（真 hook 调到 runtime 账户 feed 的 `refresh`）。 */
  readonly refresh?: (address: string) => Promise<void>;
  /** staking 读写摆设（验证人 / 用户概览 / HL 写口替身）。 */
  readonly staking?: TestStakingRuntimeOptions;
  /** 会话 master 地址；缺省 = 访客。 */
  readonly account?: string | null;
  /** master 钱包托管；null = 钱包句柄未就绪（地址在、无法签）。缺省 `"local"`。 */
  readonly custody?: "local" | "phone" | null;
  /** 测试要直接操纵缓存（摆后台重取）时传入；缺省每次新建。 */
  readonly queryClient?: QueryClient;
}

/** 把被测树包进 QueryClient + 会话 + runtime registry（staking / spot fake runtime + 测试平台 runtime）。 */
export function withStakingSpotRuntime(
  node: ReactNode,
  {
    hype = null,
    refresh,
    staking,
    account = null,
    custody = "local",
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    }),
  }: StakingSpotOptions = {},
): ReactElement {
  const spot = createTestSpotRuntime(
    hype === null
      ? {}
      : {
          tokens: [HYPE_TOKEN],
          balances: [{ coin: "HYPE", token: 150, total: hype, hold: "0", entryNtl: "0" }],
        },
  );
  // 写后回读落到账户 feed 的 `refresh`：换成测试给的实现（断言调用 / 摆失败）。
  if (refresh !== undefined) Object.assign(spot.accountFeed, { refresh });
  return (
    <QueryClientProvider client={queryClient}>
      <TestAccountProvider account={account as Address | null} custody={custody}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(spotRuntimeSlot, spot),
            bindRuntime(stakingRuntimeSlot, createTestStakingRuntime(staking)),
          ]}
        >
          {node}
        </RuntimeRegistryProvider>
      </TestAccountProvider>
    </QueryClientProvider>
  );
}

/** spot / staking 首拉是异步的：渲染后让它们落定。 */
export function settleSpotReads(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 20));
}
