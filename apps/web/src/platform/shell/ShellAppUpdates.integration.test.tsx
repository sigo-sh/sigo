// @vitest-environment jsdom
import { act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { RemovableAgentKeyStorage } from "@sigla/account";

import { WEB_CONNECT_AUTH_PORT } from "@/platform/bot/connectAuthWindow";
import { render } from "@/platform/i18n/renderWithI18n.fixture";
import { configureShellAdapter, type AppUpdates } from "@/platform/shell-adapter/shellAdapter";

import { ShellAppUpdates } from "./ShellAppUpdates";

const mocks = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("@sigla/uikit/ui/sonner", () => ({ toast: mocks.toast }));

type ToastOptions = {
  id: string;
  description: string;
  duration: number;
  action: { label: string; onClick: () => void };
  cancel: { label: string; onClick: () => void };
};

const agentKeyStorage: RemovableAgentKeyStorage = {
  get: () => Promise.resolve(undefined),
  update: (_key, updater) => Promise.resolve(updater(undefined)),
  remove: () => Promise.resolve(),
};

const install = (appUpdates: AppUpdates | null) =>
  configureShellAdapter({
    clientAppVersion: () => ({ platform: "desktop", version: "1.0.0" }),
    pairingClient: "desktop",
    agentKeyStorage,
    titleBar: null,
    systemNotifications: null,
    deepLinks: null,
    appUpdates,
    securityNotices: null,
    desktopNode: null,
    connectAuth: WEB_CONNECT_AUTH_PORT,
  });

describe("ShellAppUpdates", () => {
  let ready: ((version: string) => void) | undefined;
  const restart = vi.fn();

  beforeEach(() => {
    mocks.toast.mockReset();
    restart.mockReset();
    ready = undefined;
    install({
      onReady: (listener) => {
        ready = listener;
        return () => {
          ready = undefined;
        };
      },
      restart,
      checkNow: vi.fn(),
    });
  });

  it("壳下好新版本 → 常驻提示，点「Restart」才重启，不强制", () => {
    render(<ShellAppUpdates />);
    act(() => ready?.("1.0.57"));

    expect(mocks.toast).toHaveBeenCalledOnce();
    const [title, options] = mocks.toast.mock.calls[0] as [string, ToastOptions];
    expect(title).toBe("Update ready");
    expect(options.description).toBe(
      "Version 1.0.57 has been downloaded. Restart now, or it will be installed when you quit.",
    );
    expect(options.duration).toBe(Number.POSITIVE_INFINITY);
    expect(options.cancel.label).toBe("Later");
    expect(restart).not.toHaveBeenCalled();

    expect(options.action.label).toBe("Restart");
    options.action.onClick();
    expect(restart).toHaveBeenCalledOnce();
  });

  it("同一版本重复送达只占一条提示（按固定 id 原地更新）；卸载退订", () => {
    const view = render(<ShellAppUpdates />);
    act(() => ready?.("1.0.57"));
    act(() => ready?.("1.0.57"));
    const ids = mocks.toast.mock.calls.map(([, options]) => (options as ToastOptions).id);
    expect(new Set(ids).size).toBe(1);

    view.unmount();
    expect(ready).toBeUndefined();
  });

  it("没有自动更新能力的壳（web）什么都不挂", () => {
    install(null);
    const view = render(<ShellAppUpdates />);
    expect(view.container.innerHTML).toBe("");
    expect(mocks.toast).not.toHaveBeenCalled();
  });
});
