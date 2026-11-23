// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { setHideBalances } from "@sigla/trade-settings";

import { ForeignAccountScope } from "./ForeignAccountScope";
import { useMaskBalances } from "./useMaskBalances";

afterEach(() => {
  act(() => setHideBalances(false));
});

describe("useMaskBalances", () => {
  it("缺省（当前账户）跟随 Hide Balances 偏好开关", () => {
    const { result } = renderHook(() => useMaskBalances());
    expect(result.current).toBe(false);
    act(() => setHideBalances(true));
    expect(result.current).toBe(true);
  });

  it("ForeignAccountScope 内（vault / 第三方地址）不打码", () => {
    act(() => setHideBalances(true));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <ForeignAccountScope>{children}</ForeignAccountScope>
    );
    const { result } = renderHook(() => useMaskBalances(), { wrapper });
    expect(result.current).toBe(false);
  });
});
