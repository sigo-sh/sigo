// @vitest-environment jsdom
import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createClientVersionStatus, type ClientVersionStatus } from "@sigla/client-version";

import { render } from "@/platform/i18n/renderWithI18n.fixture";
import { configureShellAdapter, type AppUpdates } from "@/platform/shell-adapter/shellAdapter";
import { webShellAdapter } from "@/platform/shell-adapter/webShellAdapter";

import { ClientVersionBlocker } from "./ClientVersionBlocker";

const holder = vi.hoisted(() => ({ status: null as unknown as ClientVersionStatus }));
vi.mock("./webClientVersion", () => ({
  get webClientVersionStatus() {
    return holder.status;
  },
}));

const REJECTED = {
  error: "CLIENT_VERSION_UNSUPPORTED",
  platform: "web",
  minVersion: "100",
} as const;

describe("ClientVersionBlocker", () => {
  beforeEach(() => {
    holder.status = createClientVersionStatus();
    configureShellAdapter(webShellAdapter);
  });

  it("未被拒时不渲染；被拒后盖住整个 App", () => {
    render(<ClientVersionBlocker />);
    expect(screen.queryByTestId("client-version-blocker")).toBeNull();
    act(() => holder.status.report(REJECTED));
    expect(screen.getByRole("alertdialog", { name: "Update Required" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload Page" })).toBeTruthy();
  });

  it("桌面：立刻要求检查更新，下好前「Update and Restart」不可点，下好后点了即重启", () => {
    let ready: ((version: string) => void) | undefined;
    const updates: AppUpdates = {
      onReady: (listener) => {
        ready = listener;
        return () => {
          ready = undefined;
        };
      },
      restart: vi.fn(),
      checkNow: vi.fn(),
    };
    configureShellAdapter({ ...webShellAdapter, appUpdates: updates });
    holder.status.report({ ...REJECTED, platform: "desktop", minVersion: "1.0.9" });
    render(<ClientVersionBlocker />);
    expect(updates.checkNow).toHaveBeenCalledTimes(1);
    const restart = screen.getByRole("button", { name: "Update and Restart" });
    expect((restart as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Check Again" }));
    expect(updates.checkNow).toHaveBeenCalledTimes(2);
    act(() => ready?.("1.0.12"));
    expect(
      screen.getByText("Version 1.0.12 is ready. Restart Sigla to finish updating."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Update and Restart" }));
    expect(updates.restart).toHaveBeenCalledTimes(1);
  });
});
