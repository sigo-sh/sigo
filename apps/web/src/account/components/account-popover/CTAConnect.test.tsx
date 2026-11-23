// @vitest-environment jsdom
/**
 * CTAConnect + LoginDialogHost：「Log in」只有扫码一条路（ADR-0202 / ADR-0207）。
 * 扫码弹窗本体（PairingLoginDialog）替身化——它的行为由自己的测试守。
 */
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { useCloseLoginDialog, useOpenLoginDialog } from "@/platform/auth/loginDialogStore";

vi.mock("../pairing-login/PairingLoginDialog", () => ({
  PairingLoginDialog: ({
    onClose,
    onConnected,
  }: {
    readonly onClose: () => void;
    readonly onConnected: () => void;
  }) => (
    <div data-testid="pairing-login-dialog">
      <button type="button" onClick={onClose}>
        close
      </button>
      <button type="button" onClick={onConnected}>
        connected
      </button>
    </div>
  ),
}));

const { CTAConnect, LoginDialogHost } = await import("./CTAConnect");

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

afterEach(() => {
  const { result } = renderHook(() => useCloseLoginDialog());
  act(() => result.current());
  cleanup();
});

function renderConnect() {
  return render(
    <I18nProvider i18n={i18n}>
      <CTAConnect />
      <LoginDialogHost />
    </I18nProvider>,
  );
}

describe("CTAConnect", () => {
  it("「Log in」打开扫码登录弹窗", () => {
    renderConnect();
    expect(screen.queryByTestId("pairing-login-dialog")).toBeNull();

    fireEvent.click(screen.getByTestId("account-popover-connect"));

    expect(screen.getByTestId("pairing-login-dialog")).toBeTruthy();
  });

  it("关窗不执行续接动作；登录成功关窗并只执行一次续接动作", () => {
    renderConnect();
    const onConnected = vi.fn();
    const { result } = renderHook(() => useOpenLoginDialog());

    act(() => result.current(onConnected));
    fireEvent.click(screen.getByRole("button", { name: "close" }));
    expect(onConnected).not.toHaveBeenCalled();
    expect(screen.queryByTestId("pairing-login-dialog")).toBeNull();

    act(() => result.current(onConnected));
    fireEvent.click(screen.getByRole("button", { name: "connected" }));
    expect(onConnected).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("pairing-login-dialog")).toBeNull();
  });
});
