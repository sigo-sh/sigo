// eslint-disable-next-line import-x/no-extraneous-dependencies -- 测试专用 fixture，Testing Library 保持 devDependency
import { act } from "@testing-library/react";
// eslint-disable-next-line import-x/no-extraneous-dependencies -- 测试专用 fixture，Vitest 保持 devDependency
import { vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";
import { bindStakingPreferenceStorage, type Validator } from "@sigla/staking";
import type { TestStakingOverview } from "@sigla/staking/testing";
import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

import { render } from "@/platform/i18n/renderWithI18n.fixture";

import { createStakingTestEnv } from "../stakingRuntime.fixture";
import { StakingTab } from "./StakingTab";

/**
 * 读口摆设沿用「查询态」形状（`{ data, isPending, isError }`），由 fixture 译成 fake runtime 的取数行为：
 *   - 有 `data` ⇒ 首读成功；同时 `isError` ⇒ 渲染落定后再触发一次失败的后台重取（有缓存 + 后台失败）；
 *   - 无 `data` + `isError` ⇒ 首读失败；无 `data` 其余 ⇒ 首读一直挂起。
 * 每次取数都现调摆设，测试中途 `mockReturnValue` 换态即影响下一次取数（重试 / 写后回读）。
 */
export interface QueryStateFixture<T> {
  readonly data?: T | undefined;
  readonly isPending?: boolean | undefined;
  readonly isError?: boolean | undefined;
}

/** 用户概览摆设（领域形，同 fake staking runtime 的 `TestStakingOverview`）。 */
export type OverviewFixture = TestStakingOverview;

const mocks = vi.hoisted(() => ({
  /** 当前 master 地址；undefined = 访客。 */
  masterAddress: vi.fn<() => string | undefined>(),
  validators: vi.fn<() => QueryStateFixture<ReadonlyArray<Validator>>>(),
  overview: vi.fn<() => QueryStateFixture<OverviewFixture>>(),
  /**
   * spot 余额 HTTP 读口（`spotClearinghouseState` wire）：首拉与写后回读都落在这里；
   * 真 `useHyperEvmGasBalance` / `useRefreshSpotAccount` 经 fake spot runtime 读它。
   */
  spotClearinghouseState: vi.fn<() => unknown>(),
  /** HL 写口替身（真 `useStakingTransfer` / `useTokenDelegate` 经 fake staking runtime 调到这里）。 */
  exchange: {
    cDeposit: vi.fn<(params: { wei: number }) => Promise<unknown>>(),
    cWithdraw: vi.fn<(params: { wei: number }) => Promise<unknown>>(),
    tokenDelegate:
      vi.fn<
        (params: { validator: string; wei: number; isUndelegate: boolean }) => Promise<unknown>
      >(),
  },
}));

export { mocks };

interface FixtureSource<T> {
  readonly fetch: () => Promise<T>;
  /** 首读摆的是「有缓存 + 后台失败」。 */
  readonly failsInBackground: () => boolean;
}

function sourceOf<T>(read: () => QueryStateFixture<T>): FixtureSource<T> {
  let calls = 0;
  let first: QueryStateFixture<T> | undefined;
  const fetch = () => {
    calls += 1;
    const state = read();
    first ??= state;
    if (state.data !== undefined) {
      return state.isError === true && calls > 1
        ? Promise.reject(new Error("background refetch failed"))
        : Promise.resolve(state.data);
    }
    if (state.isError === true) return Promise.reject(new Error("read failed"));
    return new Promise<T>(() => undefined);
  };
  return {
    fetch,
    failsInBackground: () => first?.data !== undefined && first.isError === true,
  };
}

/** 首读（含 spot 余额）是异步的：让它们落定。 */
export function settleReads(): Promise<void> {
  return act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  });
}

// Radix（Dialog / Popover / Command）在 jsdom 缺失 pointer-capture / scrollIntoView 垫片。
Element.prototype.hasPointerCapture = vi.fn(() => false);
Element.prototype.setPointerCapture = vi.fn();
Element.prototype.releasePointerCapture = vi.fn();
Element.prototype.scrollIntoView = vi.fn();

export const ADDRESS = "0x7fea6971eb1663623690edbb779a05dd9440d824";
export const VALIDATOR_A = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
export const VALIDATOR_B = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

export function validator(over: Partial<Validator> = {}): Validator {
  return {
    address: VALIDATOR_A,
    signer: VALIDATOR_A,
    name: "Alpha",
    description: "Alpha validator",
    commissionPct: "1",
    stakeHype: "1234.9",
    isActive: true,
    isJailed: false,
    unjailableAfterMs: null,
    nRecentBlocks: 1,
    stats: {
      day: { uptimeFraction: "1", predictedApr: "0.05", nSamples: 1000 },
      week: { uptimeFraction: "0.99", predictedApr: "0.0371", nSamples: 7000 },
      month: { uptimeFraction: "0.98", predictedApr: "0.03", nSamples: 30000 },
    },
    ...over,
  };
}

/** 样本不齐位的同侪：week 档 nSamples 低于峰值 → Uptime / Est. APR 应显 N/A。 */
export function laggingValidator() {
  return validator({
    address: VALIDATOR_B,
    name: "Bravo",
    description: "Bravo validator",
    stakeHype: "10",
    stats: {
      day: { uptimeFraction: "1", predictedApr: "0.05", nSamples: 1000 },
      week: { uptimeFraction: "1", predictedApr: "0.09", nSamples: 10 },
      month: { uptimeFraction: "1", predictedApr: "0.09", nSamples: 30000 },
    },
  });
}

/** HyperEVM gas token（HYPE）元数据：有它 spot 侧可动用额才落得到 HYPE 行上。 */
const HYPE_TOKEN = {
  name: "HYPE",
  displayName: "HYPE",
  index: 150,
  tokenId: "0x0d01dc56dcaaca66ad901c959b4011ec",
  szDecimals: 2,
  weiDecimals: 8,
  evmContract: null,
  isHyperEvmNative: true,
};

/** spot 侧 HYPE 可动用 2.667396 的账户快照（wire）。 */
export const SPOT_HYPE_STATE = {
  balances: [{ coin: "HYPE", token: 150, total: "2.667396", hold: "0", entryNtl: "0" }],
};

export async function renderPage() {
  const address = mocks.masterAddress();
  const validators = sourceOf(mocks.validators);
  const overview = sourceOf(mocks.overview);
  const env = createStakingTestEnv({
    account: address === undefined ? null : (address as Address),
    staking: {
      validators: validators.fetch,
      overview: overview.fetch,
      exchange: mocks.exchange,
    },
    spot: {
      tokens: [HYPE_TOKEN],
      info: { spotClearinghouseState: () => mocks.spotClearinghouseState() },
    },
  });
  const view = render(
    env.wrap(
      <TooltipProvider>
        <StakingTab />
      </TooltipProvider>,
    ),
  );
  await settleReads();
  // 「有缓存 + 后台失败」：首读成功后补一次失败的重取。
  if (validators.failsInBackground() || overview.failsInBackground()) {
    await act(() => env.queryClient.refetchQueries({ queryKey: ["staking"] }));
    await settleReads();
  }
  return { ...view, env };
}

export function setUpStakingTab() {
  // 排序偏好是模块级单例（SIGLA-1323），未注入 storage 时退化为会话内存态——不重置会让
  // 一个用例点过的列头排序漏进下一个用例。
  bindStakingPreferenceStorage(undefined);
  mocks.masterAddress.mockReturnValue(ADDRESS);
  mocks.spotClearinghouseState.mockReset();
  mocks.spotClearinghouseState.mockResolvedValue(SPOT_HYPE_STATE);
  for (const write of Object.values(mocks.exchange)) {
    write.mockReset();
    write.mockResolvedValue({ status: "ok" });
  }
  mocks.validators.mockReturnValue({ data: [validator(), laggingValidator()] });
  mocks.overview.mockReturnValue({
    data: {
      summary: {
        delegatedHype: "12.9",
        undelegatedHype: "3.5",
        pendingWithdrawalHype: "1.25",
        nPendingWithdrawals: 2,
      },
      delegations: [{ validator: VALIDATOR_A, amountHype: "12.9", lockedUntilMs: 0 }],
      rewards: [{ timeMs: 1_700_000_000_000, source: "delegation", amountHype: "0.5" }],
      actions: [],
    },
  });
}
