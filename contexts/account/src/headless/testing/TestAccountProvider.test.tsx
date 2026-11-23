// @vitest-environment jsdom
import type { ReactNode } from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useMasterAddress } from "../hooks/useMasterAddress";
import { useTradingSigner } from "../hooks/useTradingSigner";
import {
  createTestTradingSigner,
  TEST_MASTER_ADDRESS,
  TestAccountProvider,
} from "./TestAccountProvider";

describe("TestAccountProvider", () => {
  it("真 hook 读到摆好的会话与预置 signer", async () => {
    const order = vi.fn();
    const signer = createTestTradingSigner({ exchange: { order } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <TestAccountProvider signer={signer}>{children}</TestAccountProvider>
    );
    const { result } = renderHook(
      () => ({ address: useMasterAddress(), signer: useTradingSigner() }),
      {
        wrapper,
      },
    );
    expect(result.current.address).toBe(TEST_MASTER_ADDRESS);
    await waitFor(() => expect(result.current.signer).toBe(signer));
    expect(result.current.signer?.exchange.order).toBe(order);
  });

  it("未预置 signer：provider 拒绝 ⇒ useTradingSigner 恒 undefined，不建真 client", async () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <TestAccountProvider>{children}</TestAccountProvider>
    );
    const { result } = renderHook(() => useTradingSigner(), { wrapper });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current).toBeUndefined();
  });

  it("account=null ⇒ 未连接", () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <TestAccountProvider account={null}>{children}</TestAccountProvider>
    );
    const { result } = renderHook(() => useMasterAddress(), { wrapper });
    expect(result.current).toBeUndefined();
  });

  it("未摆的 exchange 方法调用即拒", async () => {
    const signer = createTestTradingSigner();
    await expect(signer.exchange.cancel({ cancels: [] })).rejects.toThrow("exchange.cancel");
  });
});
