// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { bindModuleMockedFundsRuntime } from "../../testing/bindModuleMockedFundsRuntime";
import { useWithdrawDestinationEntry } from "./useWithdrawDestinationEntry";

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

describe("useWithdrawDestinationEntry", () => {
  it("外部钱包：固定为已连钱包，可直接提交，不走制裁闸", () => {
    const { result } = renderHook(
      () =>
        useWithdrawDestinationEntry({
          mode: "connected-wallet",
          master: MASTER,
          defaultValue: undefined,
        }),
      { wrapper },
    );
    expect(result.current.address).toBe(MASTER);
    expect(result.current.displayAddress).toBe(MASTER);
    expect(result.current.issue).toBeNull();
    expect(mocks.preTransferCheck).not.toHaveBeenCalled();
  });

  it("内嵌钱包：未填 ⇒ empty、不可提交", () => {
    const { result } = renderHook(
      () =>
        useWithdrawDestinationEntry({ mode: "custom", master: MASTER, defaultValue: undefined }),
      { wrapper },
    );
    expect(result.current.issue).toBe("empty");
    expect(result.current.address).toBeNull();
    expect(result.current.displayAddress).toBeNull();
  });

  it("内嵌钱包：填自己的 master ⇒ own-master 拦截", () => {
    const { result } = renderHook(
      () => useWithdrawDestinationEntry({ mode: "custom", master: MASTER, defaultValue: MASTER }),
      { wrapper },
    );
    expect(result.current.issue).toBe("own-master");
    expect(result.current.address).toBeNull();
  });

  it("内嵌钱包：格式合法 + 制裁闸 clear 才可提交", async () => {
    mocks.preTransferCheck.mockResolvedValue(checkResult(false));
    const { result } = renderHook(
      () =>
        useWithdrawDestinationEntry({ mode: "custom", master: MASTER, defaultValue: undefined }),
      { wrapper },
    );
    act(() => result.current.setValue(` ${DESTINATION} `));
    expect(result.current.validAddress).toBe(DESTINATION);
    expect(result.current.address).toBeNull();
    expect(result.current.displayAddress).toBe(DESTINATION);
    await waitFor(() => expect(result.current.address).toBe(DESTINATION));
  });

  it("内嵌钱包：命中制裁 ⇒ 不可提交，展示地址也撤掉，但 validAddress 仍在", async () => {
    mocks.preTransferCheck.mockResolvedValue(checkResult(true));
    const { result } = renderHook(
      () =>
        useWithdrawDestinationEntry({ mode: "custom", master: MASTER, defaultValue: DESTINATION }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.screening.status).toBe("sanctioned"));
    expect(result.current.address).toBeNull();
    expect(result.current.displayAddress).toBeNull();
    expect(result.current.validAddress).toBe(DESTINATION);
  });
});
