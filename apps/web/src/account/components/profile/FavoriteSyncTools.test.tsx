// @vitest-environment jsdom
/** 本人资料页的收藏同步工具（SIGLA-1709）：待同步 / 本机存储失败如实提示，明确导入本浏览器的收藏。 */
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { SubmitToastOptions, SubmitToastResolution } from "@sigla/uikit/ui/submit-toast";
import type { FavoriteSyncSnapshot } from "@sigla/users";

import { FavoriteSyncTools } from "./FavoriteSyncTools";

const h = vi.hoisted(() => ({
  snapshot: undefined as unknown as FavoriteSyncSnapshot,
  importGuest: vi.fn<() => Promise<boolean>>(),
  /** submitToast 落地的结果：成功 / 警告按 resolve，异常按 resolveError。 */
  landed: [] as (SubmitToastResolution | string | null)[],
}));
vi.mock("@/platform/favorites/useWebFavorites", () => ({ useWebFavorites: () => h.snapshot }));
vi.mock("@/platform/favorites/webUserFavorites", () => ({ importGuestFavorites: h.importGuest }));
vi.mock("@sigla/uikit/ui/submit-toast", () => ({
  submitToast: async (options: SubmitToastOptions<boolean>) => {
    try {
      h.landed.push(options.resolve(await options.run()));
    } catch (error) {
      h.landed.push(options.resolveError?.(error) ?? null);
    }
  },
}));

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

function snapshot(overrides: Partial<FavoriteSyncSnapshot> = {}): FavoriteSyncSnapshot {
  return {
    identity: {
      apiOrigin: "https://api.testnet.sigla.pro",
      userId: "user-a",
      walletAddress: "0x" + "a".repeat(40),
      network: "testnet",
    },
    items: [],
    pendingCount: 0,
    conflicts: 0,
    ready: true,
    storageFailed: false,
    ...overrides,
  };
}

function renderTools() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider i18n={i18n}>
        <FavoriteSyncTools />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

const importButton = () => screen.getByRole("button", { name: "Import this browser’s favorites" });

beforeEach(() => {
  h.importGuest.mockReset().mockResolvedValue(true);
  h.landed = [];
});

describe("FavoriteSyncTools", () => {
  it("没有用户身份（未登录 / mainnet）：不渲染", () => {
    h.snapshot = snapshot({ identity: null });
    const { container } = renderTools();
    expect(container.textContent).toBe("");
  });

  it("待同步修改与本机存储失败分别如实提示", () => {
    h.snapshot = snapshot({ pendingCount: 2, storageFailed: true });
    renderTools();
    expect(screen.getByText(/waiting to sync/)).toBeTruthy();
    expect(screen.getByText(/Could not save favorites in this browser/)).toBeTruthy();
  });

  it("明确导入：加完提示完成；途中换了会话提示已停止；存不进本机如实报错", async () => {
    h.snapshot = snapshot();
    renderTools();
    fireEvent.click(importButton());
    await waitFor(() =>
      expect(h.landed).toEqual([
        { tone: "success", message: "Imported this browser’s favorites." },
      ]),
    );

    h.importGuest.mockResolvedValueOnce(false);
    fireEvent.click(importButton());
    await waitFor(() =>
      expect(h.landed[1]).toEqual({
        tone: "warning",
        message: "Import stopped because your session changed. Try again.",
      }),
    );

    h.importGuest.mockRejectedValueOnce(new Error("storage"));
    fireEvent.click(importButton());
    await waitFor(() =>
      expect(h.landed[2]).toBe("Could not save favorites in this browser. Try again."),
    );
  });

  it("收藏还在加载：导入按钮不可用", () => {
    h.snapshot = snapshot({ ready: false });
    renderTools();
    expect(importButton()).toHaveProperty("disabled", true);
  });
});
