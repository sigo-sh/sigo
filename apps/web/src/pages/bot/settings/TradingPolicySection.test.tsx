// @vitest-environment jsdom
// 设置页「Trading limits」区（SIGLA-1833）：Web 只读展示 + 拉下 kill switch；没有任何调松 / 解除入口（只在手机）。
import { useState, type ReactElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import { modelAccessRuntimeSlot } from "@sigla/model-access";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { tradeExecutionRuntimeSlot, type TradingPolicyView } from "@sigla/trade-execution";
import { createTestTradeExecutionRuntime } from "@sigla/trade-execution/testing";

import { fireEvent, render, screen, waitFor } from "@/platform/i18n/renderWithI18n.fixture";

import { TradingPolicySection } from "./TradingPolicySection";

const POLICY: TradingPolicyView["policy"] = {
  mode: "per_trade",
  maxOrderNotionalUsd: "100",
  maxDailyNotionalUsd: "1000",
  maxDailyLossUsd: "200",
  dailyActionBudget: 100,
  perMinuteActionLimit: 10,
  marketAllowlist: null,
  maxAdverseDeviationPct: "5",
  maxLeverage: null,
};

const state = vi.hoisted(() => ({
  view: undefined as TradingPolicyView | undefined,
  credentials: [] as { provider: string }[],
}));

const SESSION = createTestBotOwnerSession();

/** 线上形状的凭据（自定义端点必带 endpoint）。 */
const wireCredential = (provider: string) => ({
  id: `cred-${provider}`,
  provider,
  keyLast4: "1234",
  status: "ok",
  statusChangedAt: "2026-11-01T00:00:00.000Z",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  region: null,
  balance: null,
  endpoint:
    provider === "custom"
      ? { name: "Mine", baseUrl: "https://llm.example.com/v1", models: ["m1"] }
      : null,
});

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：策略视图 = `GET /trading-policy`，拉下 kill switch = `POST /trading-policy/kill-switch`，
// 凭据 = `GET /credentials`。`state.view` 即线上 JSON（`TradingPolicyView` 本就是线上形状）。
const fake = createTestBotRuntime({
  routes: {
    "GET /trading-policy": () => state.view,
    "POST /trading-policy/kill-switch": () => state.view,
    "GET /credentials": () => ({
      credentials: state.credentials.map((c) => wireCredential(c.provider)),
    }),
  },
});
const killSwitchCalls = () =>
  fake.calls.filter((call) => call.path === "/trading-policy/kill-switch");
let restoreFetch: () => void = () => undefined;

function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(botRuntimeSlot, fake.runtime),
          bindRuntime(tradeExecutionRuntimeSlot, createTestTradeExecutionRuntime()),
          bindRuntime(modelAccessRuntimeSlot, fake.runtime),
        ]}
      >
        {children}
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}
const renderSection = (ui: ReactElement) => render(ui, { wrapper: Providers });

function view(over: Partial<TradingPolicyView> = {}): TradingPolicyView {
  return {
    policy: POLICY,
    killSwitch: { engaged: false, changedAt: null, changedBy: null },
    updatedAt: null,
    defaults: POLICY,
    canLoosen: false,
    usage: { network: "testnet", day: "2026-10-31", dailyNotionalUsd: "1250.5", dailyActions: 3 },
    ...over,
  };
}

beforeEach(() => {
  state.credentials = [];
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
});
afterEach(() => restoreFetch());

describe("TradingPolicySection", () => {
  it("只读展示当前档位与额度；唯一的按钮是「Stop now」，点下拉 kill switch", async () => {
    state.view = view();
    renderSection(<TradingPolicySection session={SESSION} demand={ACTIVE_MARKET_DATA_DEMAND} />);
    expect((await screen.findByTestId("bot-settings-trading-mode")).textContent).toBe(
      "Confirm each order",
    );
    expect(screen.getByTestId("bot-settings-limit-daily").textContent).toBe("$1,000");
    expect(screen.getByTestId("bot-settings-limit-usage").textContent).toBe("$1,250.5 · 3 actions");
    expect(screen.queryAllByRole("textbox")).toEqual([]);
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Stop now"]);
    fireEvent.click(screen.getByTestId("bot-settings-kill-switch-engage"));
    await waitFor(() => expect(killSwitchCalls()).toHaveLength(1));
    expect(killSwitchCalls()[0]?.body).toEqual({ engaged: true });
  });

  it("已拉下：显示已停、提示去手机恢复，不给解除按钮", async () => {
    state.view = view({
      killSwitch: { engaged: true, changedAt: "2026-10-31T00:00:00.000Z", changedBy: "web" },
    });
    renderSection(<TradingPolicySection session={SESSION} demand={ACTIVE_MARKET_DATA_DEMAND} />);
    expect((await screen.findByTestId("bot-settings-kill-switch-status")).textContent).toContain(
      "Resume it on your phone",
    );
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it("连过自定义端点才告知每笔确认、自动档不生效（SIGLA-1997）", async () => {
    state.view = view();
    state.credentials = [{ provider: "deepseek" }];
    const { unmount } = renderSection(
      <TradingPolicySection session={SESSION} demand={ACTIVE_MARKET_DATA_DEMAND} />,
    );
    await screen.findByTestId("bot-settings-trading-mode");
    await waitFor(() => expect(fake.calls.some((call) => call.path === "/credentials")).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByTestId("bot-settings-custom-endpoint-note")).toBeNull();
    unmount();
    state.credentials = [{ provider: "deepseek" }, { provider: "custom" }];
    renderSection(<TradingPolicySection session={SESSION} demand={ACTIVE_MARKET_DATA_DEMAND} />);
    expect((await screen.findByTestId("bot-settings-custom-endpoint-note")).textContent).toContain(
      "every order needs your confirmation",
    );
  });
});
