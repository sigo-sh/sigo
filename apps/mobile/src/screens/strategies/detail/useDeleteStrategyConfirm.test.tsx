// 策略页 ⋯ → Delete（2026-11-23 策略稿裁决 #5）：有活跃部署时不弹确认、只提示先停掉；否则走系统破坏性确认，确认后删、提示并回策略
// 列表；服务端 409（活跃部署）提示先停掉，其余失败给通用一句。真 `useDeleteStrategy` 跑在 fake runtime 上（ADR-0323 §5）。
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { strategyRuntimeSlot } from "@sigla/strategy";
import {
  createTestStrategyOwnerSession,
  createTestStrategyRuntime,
  StrategyApiError,
} from "@sigla/strategy/testing";

import { useDeleteStrategyConfirm } from "./useDeleteStrategyConfirm";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  notify: vi.fn(),
  navigate: vi.fn(),
  deleteStrategy: vi.fn(),
}));

vi.mock("@lingui/react", () => {
  const translate = (
    message: { message?: string; id?: string; values?: Record<string, string> } | string,
  ) =>
    typeof message === "string"
      ? message
      : (message.message ?? message.id ?? "").replace(
          /\{(\w+)\}/g,
          (_match, key: string) => message.values?.[key] ?? `{${key}}`,
        );
  return { useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }) };
});
vi.mock("expo-router", () => ({ useRouter: () => ({ navigate: mocks.navigate }) }));
vi.mock("../../../ui", () => ({ useConfirmDestructive: () => mocks.confirm }));
vi.mock("../../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("../../../platform/haptics/haptics", () => ({
  hapticSuccess: vi.fn(),
  hapticError: vi.fn(),
}));

type Confirm = ReturnType<typeof useDeleteStrategyConfirm>;

async function renderHook(): Promise<Confirm> {
  let captured: Confirm | null = null;
  function Harness() {
    captured = useDeleteStrategyConfirm(createTestStrategyOwnerSession());
    return null;
  }
  const runtime = createTestStrategyRuntime({ api: { deleteStrategy: mocks.deleteStrategy } });
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(strategyRuntimeSlot, runtime),
          ]}
        >
          <Harness />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  return captured!;
}

async function flush() {
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

const STRATEGY = { scriptId: "s1", name: "BTC trend rider" };

/** 弹出确认后按下红键。 */
async function confirmLast() {
  const request = mocks.confirm.mock.calls.at(-1)![0] as { onConfirm: () => void };
  await act(async () => request.onConfirm());
  await flush();
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.deleteStrategy.mockResolvedValue(undefined);
});

describe("useDeleteStrategyConfirm", () => {
  it("有活跃部署：不弹确认，只提示先停掉", async () => {
    const confirmDelete = await renderHook();
    confirmDelete({ ...STRATEGY, hasActiveDeployments: true });
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.notify).toHaveBeenCalledWith("Stop its deployments first.", "info");
  });

  it("系统破坏性确认：标题带名字、红键 Delete strategy；确认后删、提示并回列表", async () => {
    const confirmDelete = await renderHook();
    confirmDelete({ ...STRATEGY, hasActiveDeployments: false });
    const request = mocks.confirm.mock.calls[0]![0] as { title: string; confirmLabel: string };
    expect(request.title).toBe("Delete BTC trend rider?");
    expect(request.confirmLabel).toBe("Delete strategy");
    await confirmLast();
    expect(mocks.deleteStrategy).toHaveBeenCalledWith("s1");
    expect(mocks.notify).toHaveBeenCalledWith("Deleted BTC trend rider", "success");
    expect(mocks.navigate).toHaveBeenCalledWith("/strategies");
  });

  it("服务端 409：提示先停掉；其余失败给通用一句", async () => {
    const confirmDelete = await renderHook();
    mocks.deleteStrategy.mockRejectedValueOnce(
      new StrategyApiError({ code: "STRATEGY_HAS_ACTIVE_DEPLOYMENTS", status: 409 }),
    );
    confirmDelete({ ...STRATEGY, hasActiveDeployments: false });
    await confirmLast();
    expect(mocks.notify).toHaveBeenLastCalledWith("Stop its deployments first.", "error");
    mocks.deleteStrategy.mockRejectedValueOnce(new StrategyApiError({ code: "NETWORK_ERROR" }));
    confirmDelete({ ...STRATEGY, hasActiveDeployments: false });
    await confirmLast();
    expect(mocks.notify).toHaveBeenLastCalledWith(
      "Couldn’t delete the strategy. Please try again.",
      "error",
    );
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});
