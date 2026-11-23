// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { ComputerPairingSnapshot } from "@sigla/users";

import { PairingLoginDialog } from "./PairingLoginDialog";

const mocks = vi.hoisted(() => ({
  snapshot: { status: "idle" } as ComputerPairingSnapshot,
  /** start() 同步出码后的快照（真状态机当场进入 showing）；不设 = 预置快照不变。 */
  afterStart: null as ComputerPairingSnapshot | null,
  listeners: new Set<() => void>(),
  start: vi.fn(),
  cancel: vi.fn(),
  openDeposit: vi.fn(),
  toastSuccess: vi.fn(),
}));

// 替身只换配对状态机本体（`createLoginPairing`），usePairingLogin 走真实现：
// 挂载发码（start）即把预置快照通知出去，模拟状态机走到该态。
vi.mock("@/platform/auth/paired-phone/pairedPhoneRuntime", () => ({
  createLoginPairing: () => ({
    getSnapshot: () => mocks.snapshot,
    subscribe: (listener: () => void) => {
      mocks.listeners.add(listener);
      return () => mocks.listeners.delete(listener);
    },
    start: () => {
      mocks.start();
      if (mocks.afterStart) mocks.snapshot = mocks.afterStart;
      for (const listener of mocks.listeners) listener();
    },
    cancel: mocks.cancel,
    dispose: () => undefined,
  }),
}));
vi.mock("@/platform/shell/fundingDialogStore", () => ({
  useOpenDeposit: () => mocks.openDeposit,
}));
vi.mock("@sigla/uikit/ui/sonner", () => ({ toast: { success: mocks.toastSuccess } }));

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});
afterEach(() => {
  cleanup();
  mocks.listeners.clear();
  mocks.afterStart = null;
  vi.clearAllMocks();
});

function renderDialog(snapshot: ComputerPairingSnapshot) {
  mocks.snapshot = snapshot;
  const onClose = vi.fn();
  const onConnected = vi.fn();
  render(
    <I18nProvider i18n={i18n}>
      <PairingLoginDialog onClose={onClose} onConnected={onConnected} />
    </I18nProvider>,
  );
  return { onClose, onConnected };
}

describe("扫码登录弹窗（稿 web-login）", () => {
  it("打开即出码：首帧就是二维码，没有码位骨架", () => {
    mocks.afterStart = {
      status: "showing",
      pairUrl: "https://testnet.sigla.pro/pair/abc",
      expiresAt: Date.now() + 120_000,
      cancelledOnPhone: false,
    };
    renderDialog({ status: "idle" });
    expect(mocks.start).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("pairing-qr")).toBeTruthy();
    expect(
      screen.getByTestId("pairing-login-dialog").querySelector('[data-slot="skeleton"]'),
    ).toBeNull();
  });

  it("出码前那一下（idle）也不画骨架", () => {
    renderDialog({ status: "idle" });
    expect(
      screen.getByTestId("pairing-login-dialog").querySelector('[data-slot="skeleton"]'),
    ).toBeNull();
  });

  it("显示二维码（内容是 pair 链接）与倒计时；「Get the Sigla App」落到下载页", () => {
    renderDialog({
      status: "showing",
      pairUrl: "https://testnet.sigla.pro/pair/abc",
      expiresAt: Date.now() + 102_000,
      cancelledOnPhone: false,
    });
    expect(screen.getByTestId("pairing-qr")).toBeTruthy();
    expect(screen.getByTestId("pairing-countdown").textContent).toMatch(/1:4\d/);
    expect(screen.getByText("Get the Sigla App").closest("a")?.getAttribute("href")).toBe("/pair");
  });

  it("手机取消后自动换的新码：码上方提示一行", () => {
    renderDialog({
      status: "showing",
      pairUrl: "https://testnet.sigla.pro/pair/abc",
      expiresAt: Date.now() + 120_000,
      cancelledOnPhone: true,
    });
    expect(screen.getByRole("status").textContent).toBe(
      "Cancelled on your phone · here’s a new code",
    );
    expect(screen.getByTestId("pairing-qr")).toBeTruthy();
  });

  it("扫码后只显示「Scanned」、不带账户信息；取消 = 作废并换码", () => {
    renderDialog({ status: "scanned" });
    expect(screen.getByText("Scanned")).toBeTruthy();
    expect(screen.getByText("Tap Log in on your phone to finish.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.cancel).toHaveBeenCalled();
  });

  it("手机确认 → 弹窗自动关（继续被拦动作）+ toast「Logged in」，无成功页", () => {
    const { onConnected, onClose } = renderDialog({
      status: "done",
      funded: true,
      sessionExpiresAt: Date.now(),
    });
    expect(onConnected).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Logged in", undefined);
    expect(screen.queryByTestId("pairing-success")).toBeNull();
  });

  it("未入金：toast 带「Deposit」动作，点了打开充值", () => {
    const { onConnected } = renderDialog({
      status: "done",
      funded: false,
      sessionExpiresAt: Date.now(),
    });
    expect(onConnected).toHaveBeenCalledTimes(1);
    const [title, options] = mocks.toastSuccess.mock.calls[0] as [
      string,
      { action: { label: string; onClick: () => void } },
    ];
    expect(title).toBe("Logged in");
    expect(options.action.label).toBe("Deposit");
    options.action.onClick();
    expect(mocks.openDeposit).toHaveBeenCalled();
  });

  it.each([
    [{ status: "error" } as const, "pairing-error", "Try again"],
    [{ status: "expired" } as const, "pairing-expired", "Get a new code"],
  ])("%j → 可重来", (snapshot, testId, label) => {
    renderDialog(snapshot);
    expect(screen.getByTestId(testId)).toBeTruthy();
    fireEvent.click(screen.getByText(label));
    // 挂载发码一次 + 重来一次。
    expect(mocks.start).toHaveBeenCalledTimes(2);
  });
});
