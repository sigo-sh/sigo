import { describe, expect, it, vi } from "vitest";

import type { RemovableAgentKeyStorage } from "@sigla/account";

import { WEB_CONNECT_AUTH_PORT } from "@/platform/bot/connectAuthWindow";

const storage: RemovableAgentKeyStorage = {
  get: () => Promise.resolve(undefined),
  update: (_key, updater) => Promise.resolve(updater(undefined)),
  remove: () => Promise.resolve(),
};

describe("shellAdapter", () => {
  it("组合根没装就取即抛，不静默回落 web", async () => {
    vi.resetModules();
    const { shellAdapter } = await import("./shellAdapter");
    expect(() => shellAdapter()).toThrow(/configureShellAdapter/);
  });

  it("取到组合根装入的那一份", async () => {
    vi.resetModules();
    const { configureShellAdapter, shellAdapter } = await import("./shellAdapter");
    configureShellAdapter({
      clientAppVersion: () => ({ platform: "desktop", version: "1.0.0" }),
      pairingClient: "desktop",
      agentKeyStorage: storage,
      titleBar: null,
      systemNotifications: null,
      deepLinks: null,
      appUpdates: null,
      securityNotices: null,
      desktopNode: null,
      connectAuth: WEB_CONNECT_AUTH_PORT,
    });
    expect(shellAdapter().pairingClient).toBe("desktop");
    expect(shellAdapter().agentKeyStorage).toBe(storage);
  });
});
