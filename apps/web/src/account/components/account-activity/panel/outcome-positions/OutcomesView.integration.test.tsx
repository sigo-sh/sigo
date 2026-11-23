// @vitest-environment jsdom
import type { JSX, ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import { TestAccountProvider } from "@sigla/account/testing";
import { outcomeRuntimeSlot, useOutcomePositions } from "@sigla/outcome";
import { createTestOutcomeRuntime } from "@sigla/outcome/testing";
import { DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES } from "@sigla/portfolio/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND, asAddress, type Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime, FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import { act, cleanup, render, screen, waitFor } from "@/platform/i18n/renderWithI18n.fixture";

import { OutcomesView } from "./OutcomesView";

/**
 * OutcomesView 不再自己取数也不再自己持有筛选偏好（SIGLA-1452，避免与宿主的 tab 计数双订阅 /
 * 两处筛选结果不同步）：这里镜像 `AccountActivityView` 的接线方式——host 自己订
 * `useOutcomePositions`，把结果 + 偏好喂给纯渲染的 `OutcomesView`，保住 wire → DTO → 投影 → UI
 * 的端到端覆盖。本测试不点筛选器，偏好维持默认、`updateTable` 不需要真的生效。
 */
function OutcomesViewHost({ address }: { readonly address: Address }): JSX.Element {
  const { positions, isLoading, isError } = useOutcomePositions(address, ACTIVE_MARKET_DATA_DEMAND);
  return (
    <OutcomesView
      positions={positions}
      // 默认偏好（Side/Market 都是 All）不过滤任何行，故 visibleRows 直接等于 positions——
      // 本测试不点筛选器，不必再引 filterOutcomePositions 复刻一遍宿主的接线。
      visibleRows={positions}
      isLoading={isLoading}
      isError={isError}
      activeMarketKey={undefined}
      preferences={DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.outcomes}
      updateTable={() => undefined}
    />
  );
}

// 回执呈现（toast + 授权 effect）由 outcomeCloseFeedbackText.test.ts（文案）验，这里不搭 AccountContext。
vi.mock("./useOutcomeCloseReceiptPresenter", () => ({
  useOutcomeCloseReceiptPresenter: () => ({ present: vi.fn() }),
}));

// Convert 对话框需要 `useMasterAddress` 等账户 context，本测试故意不搭（只测投影 wiring）。
vi.mock("./OutcomeConvertDialog", () => ({
  OutcomeConvertDialog: () => <button data-testid="outcome-convert-trigger">Convert</button>,
}));

// Limit 对话框的裁决 / 提交行为不在本测试职责内（见上方 OutcomeCloseRowActions 同款理由）；
// 真实行为在 OutcomeCloseLimitDialog.test.tsx + OutcomesView.test.tsx 验（SIGLA-1454）。
vi.mock("./OutcomeCloseLimitDialog", () => ({
  OutcomeCloseLimitDialog: () => (
    <button data-testid="outcome-position-limit-close-trigger">Limit</button>
  ),
}));

// 镜像 PositionsView.test.tsx 的同款 Market 单元格导航 mock（SIGLA-1448）。
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en-US" }),
  Link: ({
    params,
    children,
    to: _to,
    ...rest
  }: {
    readonly to: string;
    readonly params: { readonly locale: string; readonly _splat: string };
    readonly children: ReactNode;
  }) => (
    <a href={`/${params.locale}/trade/${params._splat}`} {...rest}>
      {children}
    </a>
  ),
}));

afterEach(cleanup);

const MASTER = asAddress("0x0000000000000000000000000000000000000001");

describe("account activity OutcomesView projection integration", () => {
  it("spotClearinghouseState + outcomeMeta + WS allMids 真接线到持仓表", async () => {
    const info = {
      spotClearinghouseState: vi.fn().mockResolvedValue({
        balances: [
          { coin: "+1230", total: "20", hold: "2", entryNtl: "8" },
          // question 的 fallback 腿（outcome 999，Yes 侧）：universe DTO 不产它的 slot，
          // 只应在持仓表现出 `Fallback-Yes` 行（SIGLA-1450），端到端验证 wire → DTO → 投影全链路。
          { coin: "+9990", total: "5", hold: "1", entryNtl: "2" },
        ],
      }),
      outcomeMeta: vi.fn().mockResolvedValue({
        outcomes: [
          {
            outcome: 123,
            name: "BTC target",
            description: "",
            sideSpecs: [{ name: "Yes" }, { name: "No" }],
          },
        ],
        questions: [
          {
            question: 4,
            name: "Will BTC finish above the target?",
            description: "",
            namedOutcomes: [123],
            settledNamedOutcomes: [],
            fallbackOutcome: 999,
          },
        ],
      }),
    };
    const subscriptionClient = new FakeSubscriptionClient();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(
              outcomeRuntimeSlot,
              createTestOutcomeRuntime({ info, subscriptions: subscriptionClient }),
            ),
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          ]}
        >
          {/* 平仓写动作的未决写尝试账本按账户会话取（ADR-0204）：给一份 Ready 会话。折叠纯核与入口
              动作都是**真的**；不预置 signer ⇒ 写口未就绪，本测试不点平仓，只证投影 wiring。 */}
          <TestAccountProvider account={MASTER} agent={MASTER}>
            <TradingWriteIntentAdapterProvider
              gateKind="Ready"
              guard={() => true}
              requestEnableTrading={() => undefined}
              connect={() => undefined}
            >
              <OutcomesViewHost address={MASTER} />
            </TradingWriteIntentAdapterProvider>
          </TestAccountProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    );

    // marketLabel 现取一等市场自身名字（question 名），不再拼 `· slot 名`（SIGLA-1448）。
    expect(await screen.findByText("Will BTC finish above the target?")).toBeTruthy();
    // SIGLA-1360：市场数据走 outcome runtime 的 WS（ctxsFeed + midsFeed），不再是 REST；两条都到才算 ready。
    await waitFor(() =>
      expect(subscriptionClient.opened).toEqual(
        expect.arrayContaining(["spotAssetCtxs", "allMids"]),
      ),
    );
    // ctx markPx（估值）与 allMids（下单参考 mid）故意设不同值：持仓估值列只应跟 ctx 走，
    // 不受 allMids 影响——证伪此前误接 allMids 做估值的 bug（SIGLA-1449）。
    act(() => {
      subscriptionClient.push("spotAssetCtxs", undefined, [
        { coin: "#1230", markPx: "0.62", dayNtlVlm: "0", circulatingSupply: "0" },
        { coin: "#1231", markPx: "0.38", dayNtlVlm: "0", circulatingSupply: "0" },
      ]);
      subscriptionClient.push("allMids", undefined, { mids: { "#1230": "0.70", "#1231": "0.30" } });
    });

    // Entry/Mark Price 固定 5 位小数（outcome 精度分支，非 4 位）；entryPrice = 8/20 = 0.4。
    expect(screen.getByText("0.40000")).toBeTruthy();
    expect(await screen.findByText("0.62000")).toBeTruthy();
    // Position Value = ctx markPx 0.62 × 20 = 12.4（向下取整 2 位）+ quoteToken。
    expect(screen.getByText("12.40 USDC")).toBeTruthy();
    // PNL = 12.4 − 8 = 4.4、ROE = 4.4/8×100 = 55%：带 $ 符号与 1 位 ROE。
    expect(screen.getByText("+$4.40 (+55.0%)")).toBeTruthy();

    // fallback 腿（outcome 999 Yes）：universe DTO 透传 fallbackOutcome 后，持仓投影产出专用行——
    // 不可点击、Size/Available Size 仍是真实余额（SIGLA-1450）。
    expect(screen.getByText("5 Fallback-Yes")).toBeTruthy();
    expect(screen.getByText("4")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Fallback" })).toBeNull();
  });
});
