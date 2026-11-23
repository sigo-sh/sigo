// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { RemovableAgentKeyStorage } from "@sigla/account";

import { WEB_CONNECT_AUTH_PORT } from "@/platform/bot/connectAuthWindow";
import { configureShellAdapter, type DeepLinks } from "@/platform/shell-adapter/shellAdapter";

import { ShellDeepLinks } from "./ShellDeepLinks";

const navigate = vi.fn();
vi.mock("@/platform/routing/useNavigate", () => ({ useNavigate: () => navigate }));

const agentKeyStorage: RemovableAgentKeyStorage = {
  get: () => Promise.resolve(undefined),
  update: (_key, updater) => Promise.resolve(updater(undefined)),
  remove: () => Promise.resolve(),
};

const install = (deepLinks: DeepLinks | null) =>
  configureShellAdapter({
    clientAppVersion: () => ({ platform: "desktop", version: "1.0.0" }),
    pairingClient: "desktop",
    agentKeyStorage,
    titleBar: null,
    systemNotifications: null,
    deepLinks,
    appUpdates: null,
    securityNotices: null,
    desktopNode: null,
    connectAuth: WEB_CONNECT_AUTH_PORT,
  });

describe("ShellDeepLinks", () => {
  let open: ((route: string) => void) | undefined;

  beforeEach(() => {
    navigate.mockReset();
    open = undefined;
  });

  it("壳送来的深链路由 → 就地导航；卸载退订", () => {
    install({
      onOpen: (listener) => {
        open = listener;
        return () => {
          open = undefined;
        };
      },
    });
    const view = render(<ShellDeepLinks />);
    open?.("/trade/BTC");
    expect(navigate).toHaveBeenCalledWith("/trade/BTC");
    view.unmount();
    expect(open).toBeUndefined();
  });

  it("没有深链能力的壳（web）什么都不挂", () => {
    install(null);
    const view = render(<ShellDeepLinks />);
    expect(view.container.innerHTML).toBe("");
  });
});
