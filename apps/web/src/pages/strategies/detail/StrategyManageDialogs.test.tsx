// @vitest-environment jsdom
// 策略页 ⋯ 的改名与删除（2026-11-23 策略稿裁决 #5）：改名名字不合规不让存、存的是去首尾空白后的名字；删除成功回策略列表并 toast，
// 有活跃部署（409）提示先停掉。真 `useRenameStrategy` / `useDeleteStrategy` 跑在 fake runtime 上（ADR-0323 §5）。
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { strategyRuntimeSlot } from "@sigla/strategy";
import {
  createTestStrategyOwnerSession,
  createTestStrategyRuntime,
  StrategyApiError,
} from "@sigla/strategy/testing";

import { act, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { DeleteStrategyDialog, RenameStrategyDialog } from "./StrategyManageDialogs";

const mocks = vi.hoisted(() => ({
  renameStrategy: vi.fn(),
  deleteStrategy: vi.fn(),
  navigate: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@sigla/uikit/ui/sonner", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}));
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en-US" }),
  useNavigate: () => mocks.navigate,
}));

async function flush() {
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function renderWithRuntime(node: ReactNode) {
  const runtime = createTestStrategyRuntime({
    api: { renameStrategy: mocks.renameStrategy, deleteStrategy: mocks.deleteStrategy },
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(strategyRuntimeSlot, runtime),
        ]}
      >
        {node}
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.renameStrategy.mockResolvedValue({ id: "s1", name: "Renamed" });
  mocks.deleteStrategy.mockResolvedValue(undefined);
});

describe("RenameStrategyDialog", () => {
  it("名字为空不让存；存的是去首尾空白后的名字，存好关窗", async () => {
    const onOpenChange = vi.fn();
    renderWithRuntime(
      <RenameStrategyDialog
        session={createTestStrategyOwnerSession()}
        scriptId="s1"
        name="BTC trend rider"
        open
        onOpenChange={onOpenChange}
      />,
    );
    const input = screen.getByTestId("strategy-rename-name");
    fireEvent.change(input, { target: { value: "   " } });
    expect(screen.getByTestId("strategy-rename-submit").hasAttribute("disabled")).toBe(true);
    fireEvent.change(input, { target: { value: "  ETH swing  " } });
    fireEvent.click(screen.getByTestId("strategy-rename-submit"));
    await flush();
    expect(mocks.renameStrategy).toHaveBeenCalledWith("s1", "ETH swing");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("DeleteStrategyDialog", () => {
  const renderDelete = () =>
    renderWithRuntime(
      <DeleteStrategyDialog
        session={createTestStrategyOwnerSession()}
        scriptId="s1"
        name="BTC trend rider"
        open
        onOpenChange={vi.fn()}
      />,
    );

  it("标题带策略名、后果句写清；删掉后 toast 并回策略列表", async () => {
    renderDelete();
    expect(screen.getByText("Delete BTC trend rider?")).toBeTruthy();
    expect(screen.getByText(/stopped deployments are deleted/)).toBeTruthy();
    fireEvent.click(screen.getByTestId("strategy-delete-confirm"));
    await flush();
    expect(mocks.deleteStrategy).toHaveBeenCalledWith("s1");
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Deleted BTC trend rider");
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: "/$locale/strategies",
      params: { locale: "en-US" },
    });
  });

  it("还有活跃部署（409）：提示先停掉，不跳走", async () => {
    mocks.deleteStrategy.mockRejectedValue(
      new StrategyApiError({ code: "STRATEGY_HAS_ACTIVE_DEPLOYMENTS", status: 409 }),
    );
    renderDelete();
    fireEvent.click(screen.getByTestId("strategy-delete-confirm"));
    await flush();
    expect(mocks.toastError).toHaveBeenCalledWith("Stop its deployments first.");
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});
