// SIGLA-2071 AC2：Needs attention 两条件的判定。设备上造不出 7 天内到期的 HL 授权（有效期固定 90 天，
// 服务端 delegationKeys 与 native 策略同上限），所以 Bot 条件在这里用真 `currentDelegation` 钉：
// 出现 / 天数向上取整 / 过期窗口外与已失效时消失；备份条件同理。
import { act, createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { tradeExecutionRuntimeSlot, type Delegation } from "@sigla/trade-execution";
import { createTestTradeExecutionRuntime } from "@sigla/trade-execution/testing";

import { useNeedsAttention, type NeedsAttention } from "./useNeedsAttention";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 7, 12, 0, 0);

const mocks = vi.hoisted(() => ({
  overview: undefined as { status: string; atRiskAccounts: number } | undefined,
}));

vi.mock("../bot/useBotOwnerSession", async () => {
  const { createTestBotOwnerSession } = await import("@sigla/bot/testing");
  return { useBotOwnerSession: () => createTestBotOwnerSession() };
});
vi.mock("../wallet/backup-recovery/useBackupOverview", () => ({
  useBackupOverview: () => mocks.overview,
}));

function delegation(overrides: Partial<Delegation>): Delegation {
  return {
    id: "d1",
    venue: "hl",
    network: "testnet",
    principal: "0xabc",
    delegateAddress: "0xdef",
    scope: "trade",
    validUntil: NOW + 5 * DAY_MS,
    status: "active",
    endReason: null,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    activatedAt: "2026-10-01T00:00:00.000Z",
    lastSubmitFailure: null,
    ...overrides,
  };
}

// 真 `useDelegations` 跑在假 apps/bot 上：`GET /delegations` 返回线上 JSON；`dataUpdatedAt` 取系统时钟，故把 Date 钉在 NOW。
const state: { delegations: readonly Delegation[]; hang: boolean } = {
  delegations: [],
  hang: false,
};
const fake = createTestBotRuntime({
  routes: {
    "GET /delegations": () =>
      state.hang
        ? new Promise<never>(() => undefined)
        : { delegations: state.delegations, pendingRequest: null },
  },
});
let restoreFetch: () => void = () => undefined;

function setDelegations(list: readonly Delegation[]): void {
  state.delegations = list;
}

const roots: ReturnType<typeof createRoot>[] = [];
/** `settle` = 等授权请求落定。 */
async function run(options: { readonly settle?: boolean } = {}): Promise<NeedsAttention> {
  let result: NeedsAttention | undefined;
  function Probe(): null {
    result = useNeedsAttention({ display: true, data: true });
    return null;
  }
  const before = fake.calls.length;
  const renderer = createRoot();
  roots.push(renderer);
  await act(async () =>
    renderer.render(
      createElement(
        QueryClientProvider,
        { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
        createElement(
          RuntimeRegistryProvider,
          {
            create: () => [
              bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
              bindRuntime(botRuntimeSlot, fake.runtime),
              bindRuntime(tradeExecutionRuntimeSlot, createTestTradeExecutionRuntime()),
            ],
          },
          createElement(Probe),
        ),
      ),
    ),
  );
  if (options.settle !== false) {
    await vi.waitFor(() => expect(fake.calls.length).toBeGreaterThan(before));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
  if (result === undefined) throw new Error("hook 未渲染");
  return result;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  restoreFetch = fake.installFetch();
});

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount());
  restoreFetch();
  vi.useRealTimers();
  mocks.overview = undefined;
  state.delegations = [];
  state.hang = false;
});

describe("useNeedsAttention · Bot 交易授权", () => {
  it("7 天内到期：给出剩余天数（向上取整）", async () => {
    setDelegations([delegation({ validUntil: NOW + 5 * DAY_MS })]);
    expect((await run()).botTradingDaysLeft).toBe(5);
    setDelegations([delegation({ validUntil: NOW + 5 * DAY_MS - 1 })]);
    expect((await run()).botTradingDaysLeft).toBe(5);
    setDelegations([delegation({ validUntil: NOW + 1000 })]);
    expect((await run()).botTradingDaysLeft).toBe(1);
  });

  it("续期后（到期时间回到窗口外）不再提醒", async () => {
    setDelegations([delegation({ validUntil: NOW + 90 * DAY_MS })]);
    expect((await run()).botTradingDaysLeft).toBeUndefined();
  });

  it("已过期 / 已撤销 / 没有授权 / 数据未到：不提醒", async () => {
    setDelegations([delegation({ validUntil: NOW - 1 })]);
    expect((await run()).botTradingDaysLeft).toBeUndefined();
    setDelegations([delegation({ status: "revoked", endReason: "revoked" })]);
    expect((await run()).botTradingDaysLeft).toBeUndefined();
    setDelegations([]);
    expect((await run()).botTradingDaysLeft).toBeUndefined();
    state.hang = true;
    expect((await run({ settle: false })).botTradingDaysLeft).toBeUndefined();
  });
});

describe("useNeedsAttention · 钱包备份", () => {
  it("atRisk 给出账户数（至少 1），已备份 / 未就绪不提醒", async () => {
    mocks.overview = { status: "atRisk", atRiskAccounts: 2 };
    expect((await run()).backupAtRiskAccounts).toBe(2);
    mocks.overview = { status: "atRisk", atRiskAccounts: 0 };
    expect((await run()).backupAtRiskAccounts).toBe(1);
    mocks.overview = { status: "safe", atRiskAccounts: 0 };
    expect((await run()).backupAtRiskAccounts).toBeUndefined();
    mocks.overview = undefined;
    expect((await run()).backupAtRiskAccounts).toBeUndefined();
  });
});
