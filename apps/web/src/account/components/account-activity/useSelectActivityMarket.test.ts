// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useSelectActivityMarket } from "./useSelectActivityMarket";

const navigate = vi.fn();
vi.mock("@/platform/routing/useNavigate", () => ({ useNavigate: () => navigate }));

describe("useSelectActivityMarket", () => {
  it("perps coin / spot wsCoin 都导航到 /trade/<coin>（交易页与其它宿主同一路径）", () => {
    const { result } = renderHook(() => useSelectActivityMarket());
    result.current("BTC");
    result.current("@107");
    expect(navigate).toHaveBeenNthCalledWith(1, "/trade/BTC");
    expect(navigate).toHaveBeenNthCalledWith(2, "/trade/@107");
  });
});
