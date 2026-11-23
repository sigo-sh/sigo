// @vitest-environment jsdom
// Trading 卡在 HL 拒绝委托提交之后退出「等待确认」（SIGLA-1861）。视图带失败且 phase 不是 confirming / active。
import { useState, type ReactElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { tradeExecutionRuntimeSlot, type Delegation } from "@sigla/trade-execution";
import { createTestTradeExecutionRuntime } from "@sigla/trade-execution/testing";

import { render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { DelegationSection } from "./DelegationSection";

const NOW = Date.UTC(2026, 10, 1);

const state = vi.hoisted(() => ({
  delegations: [] as Delegation[],
}));

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en-US" }),
  Link: ({
    children,
    params,
    ...rest
  }: {
    readonly children: ReactNode;
    readonly params: { readonly locale: string; readonly section: string };
    readonly to: string;
  }) => (
    <a href={`/${params.locale}/settings/${params.section}`} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/platform/auth/paired-phone/pairedPhoneRuntime", () => ({
  phoneSignRequester: { requestBotDelegation: vi.fn() },
}));

const SESSION = createTestBotOwnerSession();

// 真 `useDelegations` 跑在假 apps/bot 上（ADR-0323 §5）：委托视图 = `GET /delegations`（`Delegation` 本就是线上形状）。
const fake = createTestBotRuntime({
  routes: {
    "GET /delegations": () => ({ delegations: state.delegations, pendingRequest: null }),
  },
});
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
        ]}
      >
        {children}
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}
const renderSection = (ui: ReactElement) => render(ui, { wrapper: Providers });

function delegation(over: Partial<Delegation> = {}): Delegation {
  return {
    id: "d1",
    venue: "hl",
    network: "testnet",
    principal: "0x1",
    delegateAddress: "0x2",
    scope: "l1_actions",
    validUntil: NOW + 90 * 86_400_000,
    status: "requested",
    endReason: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    activatedAt: null,
    lastSubmitFailure: null,
    ...over,
  };
}

beforeEach(() => {
  state.delegations = [];
  restoreFetch = fake.installFetch();
});
afterEach(() => restoreFetch());

describe("DelegationSection · 提交失败", () => {
  it("名额满：phase none、腾位文案和 Devices 入口，不再显示确认中", async () => {
    state.delegations = [
      delegation({
        lastSubmitFailure: { reason: "agent_limit_reached", at: NOW },
      }),
    ];
    renderSection(<DelegationSection session={SESSION} demand={ACTIVE_MARKET_DATA_DEMAND} />);

    const status = await screen.findByTestId("bot-settings-delegation-status");
    expect(status.getAttribute("data-phase")).toBe("none");
    expect(status.textContent).toBe("Off");
    expect(screen.queryByText("Confirming on Hyperliquid…")).toBeNull();
    expect(screen.getByTestId("bot-settings-delegation-error").textContent).toContain(
      "Hyperliquid has no free agent slot for this account. Log out a computer in Devices to free one.",
    );
    expect(screen.getByTestId("bot-settings-delegation-devices").getAttribute("href")).toBe(
      "/en-US/settings/devices",
    );
  });

  it("其它拒绝：重试文案，不再显示确认中", async () => {
    state.delegations = [delegation({ lastSubmitFailure: { reason: "rejected", at: NOW } })];
    renderSection(<DelegationSection session={SESSION} demand={ACTIVE_MARKET_DATA_DEMAND} />);

    expect((await screen.findByTestId("bot-settings-delegation-status")).textContent).toBe("Off");
    expect(screen.queryByText("Confirming on Hyperliquid…")).toBeNull();
    expect(screen.getByTestId("bot-settings-delegation-error").textContent).toBe(
      "Hyperliquid didn’t accept this approval. Try again.",
    );
    expect(screen.queryByTestId("bot-settings-delegation-devices")).toBeNull();
  });

  it("链上确认中不挂上次的名额满", async () => {
    state.delegations = [
      delegation({
        status: "submitted",
        lastSubmitFailure: { reason: "agent_limit_reached", at: NOW },
      }),
    ];
    renderSection(<DelegationSection session={SESSION} demand={ACTIVE_MARKET_DATA_DEMAND} />);

    expect(
      (await screen.findByTestId("bot-settings-delegation-status")).getAttribute("data-phase"),
    ).toBe("confirming");
    expect(screen.getByTestId("bot-settings-delegation-status").textContent).toBe(
      "Confirming on Hyperliquid…",
    );
    expect(screen.queryByTestId("bot-settings-delegation-error")).toBeNull();
  });
});
