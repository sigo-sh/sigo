// @vitest-environment jsdom
import { act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider, type RemovableAgentKeyStorage } from "@sigla/account";

import { WEB_CONNECT_AUTH_PORT } from "@/platform/bot/connectAuthWindow";
import { fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";
import { configureShellAdapter, type SecurityNotices } from "@/platform/shell-adapter/shellAdapter";

import { ShellSecurityNotices } from "./ShellSecurityNotices";

const agentKeyStorage: RemovableAgentKeyStorage = {
  get: () => Promise.resolve(undefined),
  update: (_key, updater) => Promise.resolve(updater(undefined)),
  remove: () => Promise.resolve(),
};

const NEVER_ASK = "Sigla will never ask you to enter your Keychain password.";
const DENY = "If a password prompt mentions Sigla, click Deny.";

describe("ShellSecurityNotices", () => {
  let deliver: ((notice: "agent_key_reset" | "restart_required") => void) | undefined;
  const acknowledge = vi.fn();
  const restart = vi.fn();
  const requestEnableTrading = vi.fn();

  beforeEach(() => {
    acknowledge.mockReset();
    restart.mockReset();
    requestEnableTrading.mockReset();
    deliver = undefined;
    const securityNotices: SecurityNotices = {
      onNotice: (listener) => {
        deliver = listener;
        return () => {
          deliver = undefined;
        };
      },
      acknowledge,
      restart,
    };
    configureShellAdapter({
      clientAppVersion: () => ({ platform: "desktop", version: "1.0.0" }),
      pairingClient: "desktop",
      agentKeyStorage,
      titleBar: null,
      systemNotifications: null,
      deepLinks: null,
      appUpdates: null,
      securityNotices,
      desktopNode: null,
      connectAuth: WEB_CONNECT_AUTH_PORT,
    });
  });

  function renderNotices() {
    return render(
      <TradingWriteIntentAdapterProvider
        gateKind="NeedsEnableTrading"
        guard={() => false}
        requestEnableTrading={requestEnableTrading}
        connect={() => undefined}
      >
        <ShellSecurityNotices />
      </TradingWriteIntentAdapterProvider>,
    );
  }

  it("旧 agent key 已停用 → 模态提示；钥匙串那句单列；「Enable trading」确认并打开开启交易", () => {
    renderNotices();
    expect(screen.queryByTestId("shell-security-notice")).toBeNull();
    act(() => deliver?.("agent_key_reset"));

    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("Trading key reset");
    expect(dialog.textContent).toContain("To keep trading, enable trading again.");
    expect(dialog.textContent).toContain(NEVER_ASK);
    expect(dialog.textContent).toContain(DENY);
    // 正文不再带钥匙串那句（只在提示框里出现一次）。
    expect(dialog.textContent?.split(NEVER_ASK)).toHaveLength(2);
    expect(acknowledge).not.toHaveBeenCalled();

    const primary = screen.getByTestId("shell-security-notice-primary");
    expect(primary.textContent).toBe("Enable trading");
    fireEvent.click(primary);
    expect(acknowledge).toHaveBeenCalledOnce();
    expect(requestEnableTrading).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("本次运行已锁住 → 「Restart Sigla」重启（不确认）；「Later」只确认并关闭", () => {
    renderNotices();
    act(() => deliver?.("restart_required"));

    expect(screen.getByRole("alertdialog").textContent).toContain("Trading key locked");
    const primary = screen.getByTestId("shell-security-notice-primary");
    expect(primary.textContent).toBe("Restart Sigla");
    fireEvent.click(primary);
    expect(restart).toHaveBeenCalledOnce();
    expect(acknowledge).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("shell-security-notice-later"));
    expect(acknowledge).toHaveBeenCalledOnce();
    expect(requestEnableTrading).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("重复送达同一条只出一个弹窗；卸载退订", () => {
    const view = renderNotices();
    act(() => deliver?.("agent_key_reset"));
    act(() => deliver?.("agent_key_reset"));
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
    view.unmount();
    expect(deliver).toBeUndefined();
  });
});
