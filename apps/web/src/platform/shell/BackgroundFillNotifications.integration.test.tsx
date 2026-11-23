// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import { type Address, type HyperliquidRealtime } from "@sigla/shared-kernel";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";
import { setBackgroundFillNotificationsEnabled, setSoundEnabled } from "@sigla/trade-settings";
import { toastCompat } from "@sigla/uikit/ui/sonner";

import { BackgroundFillNotifications } from "./BackgroundFillNotifications";

const ALICE: Address = "0x0000000000000000000000000000000000000001";
const BOB: Address = "0x0000000000000000000000000000000000000002";
let masterAddress: Address | undefined = ALICE;

// 会话 master 地址经真 useMasterAddress 读出（undefined = 未连接）；rerender 时按当前值重摆。
function AccountWrapper({ children }: { readonly children: ReactNode }) {
  return <TestAccountProvider account={masterAddress ?? null}>{children}</TestAccountProvider>;
}

describe("BackgroundFillNotifications", () => {
  let fakeSubscriptionClient: FakeSubscriptionClient;
  let realtime: HyperliquidRealtime;
  let showToast: ReturnType<typeof vi.spyOn>;

  const renderNotifications = () =>
    render(<BackgroundFillNotifications realtime={realtime} />, { wrapper: AccountWrapper });

  beforeEach(() => {
    masterAddress = ALICE;
    setBackgroundFillNotificationsEnabled(true);
    setSoundEnabled(true);
    fakeSubscriptionClient = new FakeSubscriptionClient();
    realtime = fakeSubscriptionClient.realtime();
    showToast = vi.spyOn(toastCompat, "show");
  });

  afterEach(() => {
    showToast.mockRestore();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    setBackgroundFillNotificationsEnabled(true);
    setSoundEnabled(true);
  });

  it("开关关闭时 unsubscribe，重新开启只绑定一次且不重放旧消息", async () => {
    renderNotifications();
    await waitFor(() =>
      expect(fakeSubscriptionClient.activeKeys()).toEqual([`notification:${ALICE}`]),
    );

    act(() => setBackgroundFillNotificationsEnabled(false));
    await waitFor(() => expect(fakeSubscriptionClient.activeKeys()).toEqual([]));
    fakeSubscriptionClient.push(
      "notification",
      { user: ALICE },
      { notification: "Suppressed fill" },
    );
    expect(showToast).not.toHaveBeenCalled();

    act(() => setBackgroundFillNotificationsEnabled(true));
    await waitFor(() =>
      expect(fakeSubscriptionClient.activeKeys()).toEqual([`notification:${ALICE}`]),
    );
    expect(fakeSubscriptionClient.opened).toEqual([
      `notification:${ALICE}`,
      `notification:${ALICE}`,
    ]);
    expect(showToast).not.toHaveBeenCalled();
  });

  it("账户变化时释放旧订阅并精确绑定新账户，卸载时清理页面订阅", async () => {
    const view = renderNotifications();
    await waitFor(() =>
      expect(fakeSubscriptionClient.activeKeys()).toEqual([`notification:${ALICE}`]),
    );

    masterAddress = BOB;
    view.rerender(<BackgroundFillNotifications realtime={realtime} />);
    await waitFor(() =>
      expect(fakeSubscriptionClient.activeKeys()).toEqual([`notification:${BOB}`]),
    );
    expect(fakeSubscriptionClient.closed).toEqual([`notification:${ALICE}`]);

    view.unmount();
    await waitFor(() => expect(fakeSubscriptionClient.activeKeys()).toEqual([]));
    expect(fakeSubscriptionClient.closed).toEqual([`notification:${ALICE}`, `notification:${BOB}`]);
  });

  it("hidden document 仍把服务端原文映射为一次 success toast，且不发声（成交声音归 FillSound）", async () => {
    const playAudio = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    renderNotifications();
    await waitFor(() =>
      expect(fakeSubscriptionClient.activeKeys()).toEqual([`notification:${ALICE}`]),
    );
    act(() => {
      fakeSubscriptionClient.push(
        "notification",
        { user: ALICE },
        { notification: "Resting order filled" },
      );
    });

    expect(showToast).toHaveBeenCalledOnce();
    expect(showToast).toHaveBeenCalledWith("Resting order filled", { type: "success" });
    expect(playAudio).not.toHaveBeenCalled();
    playAudio.mockRestore();
  });
});
