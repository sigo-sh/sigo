// @vitest-environment jsdom
import type { ReactElement, ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render as rtlRender, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AccountAbstractionMode } from "@sigla/account";
import { TEST_MASTER_ADDRESS, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot, type PerpsRuntime } from "@sigla/perps";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import { AccountTypeDialog } from "./AccountTypeDialog";

/** HL `userSetAbstraction` 写口替身：真 `useChangeAccountType` 经真 AccountModeRepository 落到这里。 */
const userSetAbstraction = vi.fn<(args: unknown) => Promise<unknown>>();
/** HL `userAbstraction` 读到的权威模式：真 `useAccountMode` 经 `TestAccountProvider` 的读替身取它。 */
let currentMode: AccountAbstractionMode = "unifiedAccount";
let connected = true;
let masterCustody: "local" | "phone" = "local";

vi.mock("sonner", () => ({
  toast: {
    loading: vi.fn(() => "toast-id"),
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
  },
}));

/** 假 perps runtime：只给写后回读门要的两条账户 feed（SIG-64 起回读即 feed 的 refreshAll）。 */
function fakePerpsRuntime() {
  const feed = () => ({
    refresh: vi.fn(() => Promise.resolve()),
    refreshAll: vi.fn(() => Promise.resolve()),
  });
  return { account: { summary: feed(), openOrders: feed() } };
}

i18n.load("en-US", {});
i18n.activate("en-US");

function render(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const perps = fakePerpsRuntime();
  return rtlRender(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        {/* 写后回读走真 `useRefreshSpotAccounts`，跑在 fake spot runtime 上。 */}
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(spotRuntimeSlot, createTestSpotRuntime()),
            bindRuntime(perpsRuntimeSlot, perps as unknown as PerpsRuntime),
          ]}
        >
          <TestAccountProvider
            account={connected ? TEST_MASTER_ADDRESS : null}
            custody={masterCustody}
            accountMode={{
              info: { userAbstraction: () => Promise.resolve(currentMode) },
              exchange: { userSetAbstraction },
            }}
          >
            <I18nProvider i18n={i18n}>{children}</I18nProvider>
          </TestAccountProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>
    ),
  });
}

beforeEach(() => {
  currentMode = "unifiedAccount";
  connected = true;
  masterCustody = "local";
  userSetAbstraction.mockReset();
  userSetAbstraction.mockResolvedValue({ status: "ok" });
});

afterEach(cleanup);

describe("AccountTypeDialog", () => {
  it("phone 会话：交接态，无 Confirm（SIGLA-1800）", async () => {
    masterCustody = "phone";
    render(<AccountTypeDialog />);
    fireEvent.click(await screen.findByRole("button", { name: "Unified" }));
    expect(screen.getByTestId("account-type-phone-handoff")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
  });

  it("展示权威当前模式，且只提供 Unified、Portfolio Margin、Manual 三态", async () => {
    render(<AccountTypeDialog />);

    fireEvent.click(await screen.findByRole("button", { name: "Unified" }));

    expect(screen.getByRole("heading", { name: "Account Type" })).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(screen.getByRole("radio", { name: "Unified Account" }).getAttribute("data-state")).toBe(
      "checked",
    );
    // 推荐 / 当前生效改成标题后的徽标，不进 radio 可及名。
    expect(screen.getByText("Recommended")).toBeTruthy();
    expect(screen.getAllByText("Current")).toHaveLength(1);
    expect(screen.getByRole("radio", { name: "Portfolio Margin" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Manual" })).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "Portfolio Margin" }));
    expect(screen.getByTestId("portfolio-margin-note").textContent).toContain("under $25M");
    expect(screen.getByRole("button", { name: "Confirm" })).not.toHaveProperty("disabled", true);
  });

  it("legacy default 读态兼容显示为 Manual", async () => {
    currentMode = "default";
    render(<AccountTypeDialog />);

    expect(await screen.findByRole("button", { name: "Manual" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Manual" }));
    expect(screen.getByRole("radio", { name: "Manual" }).getAttribute("data-state")).toBe(
      "checked",
    );
  });

  it("master wallet 未连接时入口诚实禁用", () => {
    connected = false;
    render(<AccountTypeDialog />);

    expect(screen.getByTestId("account-type-btn")).toHaveProperty("disabled", true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("pending 时锁定选择、确认与关闭", async () => {
    // 切换写永不落地 ⇒ 真 mutation 停在 pending。
    userSetAbstraction.mockReturnValue(new Promise(() => undefined));
    render(<AccountTypeDialog />);

    fireEvent.click(await screen.findByRole("button", { name: "Unified" }));
    fireEvent.click(screen.getByRole("radio", { name: "Portfolio Margin" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() =>
      expect(screen.getByRole("radio", { name: "Manual" })).toHaveProperty("disabled", true),
    );
    expect(userSetAbstraction).toHaveBeenCalledOnce();
    const dialog = screen.getByRole("dialog");
    expect(screen.getByRole("radio", { name: "Manual" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Confirm" })).toHaveProperty("disabled", true);

    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});
