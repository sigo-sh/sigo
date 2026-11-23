// @vitest-environment jsdom
// 设置页「Computer」区（SIGLA-2206，规格 §9.5）：状态徽标、重置按钮（二次确认）、最近一次重置就地渲染。
import { useState, type ReactElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import {
  createTestBotOwnerSession,
  createTestBotRuntime,
  testBotResponse,
} from "@sigla/bot/testing";
import { executionTargetRuntimeSlot, type ComputerSettingsView } from "@sigla/execution-target";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { fireEvent, render, screen, waitFor } from "@/platform/i18n/renderWithI18n.fixture";

import { ComputerSection } from "./ComputerSection";

const state = vi.hoisted(() => ({
  view: undefined as ComputerSettingsView | undefined,
  isError: false,
  confirm: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@sigla/uikit/ui/alert-dialog", () => ({ confirm: state.confirm }));
vi.mock("@sigla/uikit/ui/sonner", () => ({
  toast: { success: state.toastSuccess, error: state.toastError },
}));

const SESSION = createTestBotOwnerSession();

// 真 `useBotComputer` / `useResetComputer` 跑在假 apps/bot 上（ADR-0323 §5）：设置视图 = `GET /computer`，重置 = `POST /computer/reset`。
// `state.view` 为 undefined = 读还在路上（端点永不落定）；`state.isError` = 读 500。
const fake = createTestBotRuntime({
  routes: {
    "GET /computer": () =>
      state.isError
        ? testBotResponse(500)
        : state.view === undefined
          ? new Promise<never>(() => undefined)
          : state.view,
    "POST /computer/reset": () => undefined,
  },
});
const resetCalls = () => fake.calls.filter((call) => call.path === "/computer/reset");
let restoreFetch: () => void = () => undefined;

function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  return (
    <QueryClientProvider client={client}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(botRuntimeSlot, fake.runtime),
          bindRuntime(executionTargetRuntimeSlot, fake.runtime),
        ]}
      >
        {children}
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}
const renderSection = (ui: ReactElement) => render(ui, { wrapper: Providers });

function view(over: Partial<ComputerSettingsView> = {}): ComputerSettingsView {
  return { status: "idle", lastResetAt: null, lastResetBy: null, bannedAt: null, ...over };
}

beforeEach(() => {
  state.isError = false;
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
  state.confirm.mockReset();
  state.toastSuccess.mockReset();
  state.toastError.mockReset();
});
afterEach(() => restoreFetch());

describe("ComputerSection", () => {
  it("待机：状态 Idle + 说明；最近一次重置就地渲染（时间 + 触发端）", async () => {
    state.view = view({
      lastResetAt: "2026-11-02T14:02:00.000Z",
      lastResetBy: "web",
    });
    renderSection(<ComputerSection session={SESSION} demand={ACTIVE_MARKET_DATA_DEMAND} />);
    expect((await screen.findByTestId("bot-settings-computer-status")).textContent).toBe("Idle");
    expect(screen.getByTestId("bot-settings-computer-last-reset").textContent).toContain(
      "Last reset",
    );
    expect(screen.getByTestId("bot-settings-computer-last-reset").textContent).toContain(
      "from web",
    );
    expect(screen.getByTestId("bot-settings-computer-reset").hasAttribute("disabled")).toBe(false);
  });

  it("运行中：状态 Running", async () => {
    state.view = view({ status: "running" });
    renderSection(<ComputerSection session={SESSION} demand={ACTIVE_MARKET_DATA_DEMAND} />);
    expect((await screen.findByTestId("bot-settings-computer-status")).textContent).toBe("Running");
  });

  it("没有电脑：Not set up，重置按钮置灰（没东西可重置）", async () => {
    state.view = view({ status: "none" });
    renderSection(<ComputerSection session={SESSION} demand={ACTIVE_MARKET_DATA_DEMAND} />);
    expect((await screen.findByTestId("bot-settings-computer-status")).textContent).toBe(
      "Not set up",
    );
    expect(screen.getByTestId("bot-settings-computer-reset").hasAttribute("disabled")).toBe(true);
  });

  it("运营封禁（SIGLA-2207）：状态 Turned off + 原因横幅 + 封禁时间，重置置灰、不再显示最近一次重置", async () => {
    state.view = view({
      status: "idle",
      bannedAt: "2026-11-08T09:40:00.000Z",
      lastResetAt: "2026-11-02T14:02:00.000Z",
      lastResetBy: "web",
    });
    renderSection(<ComputerSection session={SESSION} demand={ACTIVE_MARKET_DATA_DEMAND} />);
    expect((await screen.findByTestId("bot-settings-computer-status")).textContent).toBe(
      "Turned off",
    );
    expect(screen.getByTestId("bot-settings-computer-banned").textContent).toContain(
      "Computer is turned off for your account",
    );
    expect(screen.getByTestId("bot-settings-computer-banned").textContent).toContain(
      "activity that broke our usage rules",
    );
    expect(screen.getByTestId("bot-settings-computer-banned-at").textContent).toContain(
      "Turned off",
    );
    expect(screen.queryByTestId("bot-settings-computer-last-reset")).toBeNull();
    expect(screen.getByTestId("bot-settings-computer-reset").hasAttribute("disabled")).toBe(true);
  });

  it("解封后（bannedAt = null）回到普通状态，重置可用", async () => {
    state.view = view({ status: "idle" });
    renderSection(<ComputerSection session={SESSION} demand={ACTIVE_MARKET_DATA_DEMAND} />);
    expect((await screen.findByTestId("bot-settings-computer-status")).textContent).toBe("Idle");
    expect(screen.queryByTestId("bot-settings-computer-banned")).toBeNull();
    expect(screen.getByTestId("bot-settings-computer-reset").hasAttribute("disabled")).toBe(false);
  });

  it("重置走二次确认：取消不发请求，确认才调 reset", async () => {
    state.view = view();
    state.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    renderSection(<ComputerSection session={SESSION} demand={ACTIVE_MARKET_DATA_DEMAND} />);

    fireEvent.click(await screen.findByTestId("bot-settings-computer-reset"));
    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1));
    expect(resetCalls()).toHaveLength(0);

    fireEvent.click(screen.getByTestId("bot-settings-computer-reset"));
    await waitFor(() => expect(resetCalls()).toHaveLength(1));
  });

  it("视图读不到 / 读失败：整个区块不渲染", async () => {
    state.view = undefined;
    const { container, unmount } = renderSection(
      <ComputerSection session={SESSION} demand={ACTIVE_MARKET_DATA_DEMAND} />,
    );
    expect(container.querySelector('[data-testid="bot-settings-computer"]')).toBeNull();
    unmount();
    state.view = view();
    state.isError = true;
    const second = renderSection(
      <ComputerSection session={SESSION} demand={ACTIVE_MARKET_DATA_DEMAND} />,
    );
    // 读失败的应答落定后仍不渲染
    // 第一次渲染（读在路上）已发过一次 GET，这次是第二次
    await waitFor(() => expect(fake.calls).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(second.container.querySelector('[data-testid="bot-settings-computer"]')).toBeNull();
  });
});
