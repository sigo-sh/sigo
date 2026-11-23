// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MidsFeed } from "@sigla/shared-kernel";

import { useCloseAllPositions } from "./useCloseAllPositions";

let feed: MidsFeed;
let isSubscribed = false;

vi.mock("@sigla/account", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/account")>()),
  useTradingSigner: () => ({}),
}));
vi.mock("../../providers/perpsRuntimeSlot", () => ({
  usePerpsRuntime: () => ({ mids: feed }),
}));

vi.mock("@tanstack/react-query", () => ({
  useMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("../order/useExchangeRepo", () => ({ useExchangeBundle: () => undefined }));

beforeEach(() => {
  isSubscribed = false;
  feed = new MidsFeed(() => {
    isSubscribed = true;
    return () => {
      isSubscribed = false;
    };
  });
});

describe("useCloseAllPositions", () => {
  it("自行 retain allMids，并在卸载后 release", () => {
    const { unmount } = renderHook(() => useCloseAllPositions());

    expect(isSubscribed).toBe(true);
    unmount();
    expect(isSubscribed).toBe(false);
  });
});
