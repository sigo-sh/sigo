// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import { render } from "@/platform/i18n/renderWithI18n.fixture";

import { SpotDustingField } from "./SpotDustingField";

const ADDRESS = asAddress("0x7fea6971eb1663623690edbb779a05dd9440d824");

const mocks = vi.hoisted(() => ({
  /** `false` = 未连接钱包。 */
  connected: true,
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@sigla/uikit/ui/sonner", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}));

/**
 * 摆服务端 dusting 值（webData3 `userState.optOutOfSpotDusting`，`undefined` = 帧未到）与 `spotUser` 写口，
 * 渲染真 `useSpotDusting`（fake spot runtime + 已就绪的写意图门）。会话走 `TestAccountProvider`：
 * 真 `useSpotDusting` 经 signer 拿写口，测试 signer 只给 SDK `spotUser`（toggleSpotDusting 的唯一出口）。
 */
function renderField(
  enabled: boolean | undefined,
  spotUser = vi.fn(async (_action: unknown) => ({ status: "ok" })),
) {
  const signer = createTestTradingSigner({ accountAddress: ADDRESS, exchange: { spotUser } });
  const runtime = createTestSpotRuntime({
    frames:
      enabled === undefined
        ? []
        : [
            {
              method: "webData3",
              params: { user: ADDRESS },
              data: { userState: enabled ? {} : { optOutOfSpotDusting: true } },
            },
          ],
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(spotRuntimeSlot, runtime),
        ]}
      >
        <TestAccountProvider account={mocks.connected ? ADDRESS : null} signer={signer}>
          <TradingWriteIntentAdapterProvider
            gateKind="Ready"
            guard={() => true}
            requestEnableTrading={vi.fn()}
            connect={vi.fn()}
          >
            <SpotDustingField />
          </TradingWriteIntentAdapterProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
  return { spotUser };
}

afterEach(() => {
  mocks.connected = true;
  vi.clearAllMocks();
});

describe("SpotDustingField", () => {
  it("未连接钱包时整段不出现", () => {
    mocks.connected = false;
    renderField(true);
    expect(screen.queryByRole("switch", { name: "Auto-convert dust" })).toBeNull();
  });

  it("服务端值未到：开关禁用", () => {
    renderField(undefined);
    expect(screen.getByRole("switch", { name: "Auto-convert dust" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("开 → 关：发起切到关的动作，成功 toast 跟白话标题", async () => {
    const { spotUser } = renderField(true);
    const toggle = screen.getByRole("switch", { name: "Auto-convert dust" });
    await waitFor(() => expect(toggle.getAttribute("data-state")).toBe("checked"));
    await waitFor(() => expect(toggle).toHaveProperty("disabled", false));
    expect(
      screen.getByText("Daily convert unsellable small spot balances to USDC (≤ $1)"),
    ).toBeTruthy();

    fireEvent.click(toggle);
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalled());
    // 切到「关」= 退出 dusting：只发一次 toggleSpotDusting(optOut: true)。
    expect(spotUser).toHaveBeenCalledTimes(1);
    expect(spotUser).toHaveBeenCalledWith({ toggleSpotDusting: { optOut: true } });
    expect(mocks.toastSuccess.mock.calls[0]?.[0]).toBe("Disabled auto-convert dust");
  });

  it("关 → 开：成功 toast「Enabled auto-convert dust」", async () => {
    renderField(false);
    const toggle = screen.getByRole("switch", { name: "Auto-convert dust" });
    await waitFor(() => expect(toggle).toHaveProperty("disabled", false));
    expect(toggle.getAttribute("data-state")).toBe("unchecked");
    fireEvent.click(toggle);
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalled());
    expect(mocks.toastSuccess.mock.calls[0]?.[0]).toBe("Enabled auto-convert dust");
  });

  it("HL 拒绝：error toast 透出协议原因", async () => {
    renderField(
      true,
      vi.fn(async () => {
        throw new Error("Insufficient permissions");
      }),
    );
    const toggle = screen.getByRole("switch", { name: "Auto-convert dust" });
    await waitFor(() => expect(toggle).toHaveProperty("disabled", false));
    fireEvent.click(toggle);
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled());
    expect(mocks.toastError.mock.calls[0]?.[0]).toBe("Insufficient permissions");
  });
});
