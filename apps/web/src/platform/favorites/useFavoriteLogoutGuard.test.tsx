// @vitest-environment jsdom
/**
 * 主动退出前的收藏收口（SIGLA-1709，ADR-0205）：有待同步修改先确认，取消就不退；确认后清该用户本机收藏缓存再退出，
 * 清不掉就不退。云端数据不动。
 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, fireEvent, renderHook, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { FavoriteSyncSnapshot } from "@sigla/users";

import { useFavoriteLogoutGuard } from "./useFavoriteLogoutGuard";

const h = vi.hoisted(() => ({
  snapshot: undefined as unknown as FavoriteSyncSnapshot,
  clear: vi.fn<(identity: unknown) => Promise<void>>(),
  toast: { info: vi.fn(), error: vi.fn() },
}));
vi.mock("./webUserFavorites", () => ({
  webFavorites: { controller: { snapshot: () => h.snapshot, clear: h.clear } },
}));
vi.mock("@sigla/uikit/ui/sonner", () => ({ toast: h.toast }));

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

const identity = {
  apiOrigin: "https://api.testnet.sigla.pro",
  userId: "user-a",
  walletAddress: "0x" + "a".repeat(40),
  network: "testnet" as const,
};

function favorites(overrides: Partial<FavoriteSyncSnapshot> = {}): FavoriteSyncSnapshot {
  return {
    identity,
    items: [],
    pendingCount: 0,
    conflicts: 0,
    ready: true,
    storageFailed: false,
    ...overrides,
  };
}

function guard(logout = vi.fn(() => Promise.resolve())) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <I18nProvider i18n={i18n}>{children}</I18nProvider>
  );
  const { result } = renderHook(() => useFavoriteLogoutGuard(logout), { wrapper });
  return { logout, run: () => result.current() };
}

beforeEach(() => {
  h.clear.mockReset().mockResolvedValue(undefined);
  h.toast.info.mockReset();
  h.toast.error.mockReset();
});

describe("useFavoriteLogoutGuard", () => {
  it("没有待同步修改：清掉该用户的本机收藏缓存后直接退出，不弹确认", async () => {
    h.snapshot = favorites();
    const { logout, run } = guard();
    await act(run);
    expect(h.clear).toHaveBeenCalledWith(identity);
    expect(logout).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("有待同步修改：先确认；取消就不退、缓存保留", async () => {
    h.snapshot = favorites({ pendingCount: 2 });
    const { logout, run } = guard();
    let pending!: Promise<void>;
    act(() => {
      pending = run();
    });
    expect(await screen.findByText("Discard unsynced favorites?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await act(() => pending);
    expect(h.clear).not.toHaveBeenCalled();
    expect(logout).not.toHaveBeenCalled();
  });

  it("本机存储失败也先确认；确认放弃后清缓存再退出", async () => {
    h.snapshot = favorites({ storageFailed: true });
    const { logout, run } = guard();
    let pending!: Promise<void>;
    act(() => {
      pending = run();
    });
    fireEvent.click(await screen.findByRole("button", { name: "Discard and log out" }));
    await act(() => pending);
    expect(h.clear).toHaveBeenCalledWith(identity);
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it("本机缓存清不掉：提示仍在登录，不退出", async () => {
    h.snapshot = favorites();
    h.clear.mockRejectedValue(new Error("storage"));
    const { logout, run } = guard();
    await act(run);
    expect(logout).not.toHaveBeenCalled();
    expect(h.toast.error).toHaveBeenCalledWith(
      "Could not clear this browser’s favorites. You are still logged in. Try again.",
    );
  });

  it("收藏还在加载：提示稍后再退，不退出；未登录（无用户身份）直接退出", async () => {
    h.snapshot = favorites({ ready: false });
    const loading = guard();
    await act(loading.run);
    expect(loading.logout).not.toHaveBeenCalled();
    expect(h.toast.info).toHaveBeenCalledTimes(1);

    h.snapshot = favorites({ identity: null });
    const guest = guard();
    await act(guest.run);
    expect(h.clear).not.toHaveBeenCalled();
    expect(guest.logout).toHaveBeenCalledTimes(1);
  });
});
