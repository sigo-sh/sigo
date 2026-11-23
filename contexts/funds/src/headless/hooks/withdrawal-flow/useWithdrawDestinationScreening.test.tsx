// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { bindModuleMockedFundsRuntime } from "../../testing/bindModuleMockedFundsRuntime";
import { useWithdrawDestinationScreening } from "./useWithdrawDestinationScreening";

const mocks = vi.hoisted(() => ({ preTransferCheck: vi.fn() }));

vi.mock("@sigla/shared-kernel", async (importActual) => ({
  ...(await importActual<typeof import("@sigla/shared-kernel")>()),
  createInfoClient: () => ({ preTransferCheck: mocks.preTransferCheck }),
}));

const MASTER: Address = "0x7fea6971eb1663623690edbb779a05dd9440d824";
const DESTINATION: Address = "0xab5801a7d398351b8be11c439e05c5b3259aec9b";

const platform = createTestPlatformRuntime();

function wrapper({ children }: PropsWithChildren) {
  return createElement(
    QueryClientProvider,
    { client: new QueryClient() },
    createElement(
      RuntimeRegistryProvider,
      {
        create: () => [bindRuntime(platformRuntimeSlot, platform), bindModuleMockedFundsRuntime()],
      },
      children,
    ),
  );
}

function checkResult(isSanctioned: boolean) {
  return { fee: "1.0", isSanctioned, userExists: false, userHasSentTx: false };
}

beforeEach(() => {
  mocks.preTransferCheck.mockReset();
});

describe("useWithdrawDestinationScreening", () => {
  it("没有可查的目的地址（未填 / 校验未过）⇒ idle，不发请求", () => {
    const { result } = renderHook(
      () => useWithdrawDestinationScreening({ master: MASTER, destination: null }),
      { wrapper },
    );
    expect(result.current.status).toBe("idle");
    expect(mocks.preTransferCheck).not.toHaveBeenCalled();
  });

  it("查询中 ⇒ checking；未受制裁 ⇒ clear（激活费 / 未发过 tx 不进判定）；查的是目的地址、来源是 master", async () => {
    mocks.preTransferCheck.mockResolvedValue(checkResult(false));
    const { result } = renderHook(
      () => useWithdrawDestinationScreening({ master: MASTER, destination: DESTINATION }),
      { wrapper },
    );
    expect(result.current.status).toBe("checking");
    await waitFor(() => expect(result.current.status).toBe("clear"));
    expect(mocks.preTransferCheck).toHaveBeenCalledWith({ user: DESTINATION, source: MASTER });
  });

  it("受制裁 ⇒ sanctioned", async () => {
    mocks.preTransferCheck.mockResolvedValue(checkResult(true));
    const { result } = renderHook(
      () => useWithdrawDestinationScreening({ master: MASTER, destination: DESTINATION }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.status).toBe("sanctioned"));
  });

  it("读取失败 ⇒ unavailable（fail closed）；recheck 重新查询后可恢复", async () => {
    mocks.preTransferCheck.mockRejectedValue(new Error("network down"));
    const { result } = renderHook(
      () => useWithdrawDestinationScreening({ master: MASTER, destination: DESTINATION }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.status).toBe("unavailable"), { timeout: 4_000 });

    let resolve: (value: ReturnType<typeof checkResult>) => void = () => undefined;
    mocks.preTransferCheck.mockReturnValue(new Promise((r) => (resolve = r)));
    act(() => result.current.recheck());
    await waitFor(() => expect(result.current.status).toBe("checking"));
    await act(async () => resolve(checkResult(false)));
    await waitFor(() => expect(result.current.status).toBe("clear"));
  });
});
