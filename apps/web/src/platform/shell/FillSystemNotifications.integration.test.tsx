// @vitest-environment jsdom
import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RemovableAgentKeyStorage } from "@sigla/account";
import { TestAccountProvider } from "@sigla/account/testing";
import { type Address, type HyperliquidRealtime } from "@sigla/shared-kernel";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";
import { setBackgroundFillNotificationsEnabled } from "@sigla/trade-settings";

import { WEB_CONNECT_AUTH_PORT } from "@/platform/bot/connectAuthWindow";
import { render } from "@/platform/i18n/renderWithI18n.fixture";
import {
  configureShellAdapter,
  type SystemNotifications,
} from "@/platform/shell-adapter/shellAdapter";

import { FillSystemNotifications } from "./FillSystemNotifications";

const ALICE: Address = "0x0000000000000000000000000000000000000001";
const navigate = vi.fn();

vi.mock("@/platform/routing/useNavigate", () => ({ useNavigate: () => navigate }));

const agentKeyStorage: RemovableAgentKeyStorage = {
  get: () => Promise.resolve(undefined),
  update: (_key, updater) => Promise.resolve(updater(undefined)),
  remove: () => Promise.resolve(),
};

const wireFill = (tid: number, coin = "ETH", extra: Record<string, unknown> = {}) => ({
  coin,
  px: "2700",
  sz: "0.01",
  side: "B",
  time: 1_700_000_000_000 + tid,
  oid: tid,
  hash: `0x${tid.toString(16).padStart(64, "0")}`,
  tid,
  ...extra,
});

describe("FillSystemNotifications", () => {
  let fakeSubscriptionClient: FakeSubscriptionClient;
  let realtime: HyperliquidRealtime;
  let activate: ((route: string) => void) | undefined;
  let systemNotifications: SystemNotifications & { show: ReturnType<typeof vi.fn> };

  const install = (notifications: SystemNotifications | null) =>
    configureShellAdapter({
      clientAppVersion: () => ({ platform: "desktop", version: "1.0.0" }),
      pairingClient: "desktop",
      agentKeyStorage,
      titleBar: null,
      systemNotifications: notifications,
      deepLinks: null,
      appUpdates: null,
      securityNotices: null,
      desktopNode: null,
      connectAuth: WEB_CONNECT_AUTH_PORT,
    });

  // 会话固定 ALICE：真 useMasterAddress 从 TestAccountProvider 读出。
  const subject = () => (
    <TestAccountProvider account={ALICE}>
      <FillSystemNotifications realtime={realtime} />
    </TestAccountProvider>
  );

  const pushFills = (fills: unknown[], isSnapshot?: boolean) =>
    act(() =>
      fakeSubscriptionClient.push(
        "userFills",
        { user: ALICE },
        { user: ALICE, fills, ...(isSnapshot === undefined ? {} : { isSnapshot }) },
      ),
    );

  const renderSubscribed = async () => {
    render(subject());
    await waitFor(() =>
      expect(fakeSubscriptionClient.activeKeys()).toEqual([`userFills:${ALICE}`]),
    );
  };

  beforeEach(() => {
    navigate.mockReset();
    setBackgroundFillNotificationsEnabled(true);
    fakeSubscriptionClient = new FakeSubscriptionClient();
    realtime = fakeSubscriptionClient.realtime();
    activate = undefined;
    systemNotifications = {
      show: vi.fn<SystemNotifications["show"]>(),
      dismiss: vi.fn(),
      setBadgeCount: vi.fn(),
      onActivate: (listener) => {
        activate = listener;
        return () => {
          activate = undefined;
        };
      },
    };
    install(systemNotifications);
  });

  afterEach(() => act(() => setBackgroundFillNotificationsEnabled(true)));

  it("snapshot 不弹；新成交按市场弹一条，路由指向该市场", async () => {
    await renderSubscribed();
    pushFills([wireFill(1), wireFill(2)], true);
    expect(systemNotifications.show).not.toHaveBeenCalled();

    pushFills([wireFill(3), wireFill(4)]);
    expect(systemNotifications.show.mock.calls).toEqual([
      [{ title: "New fill", body: "New fill in ETH", route: "/trade/ETH" }],
    ]);
  });

  it("重连回放 snapshot 后重复到达的旧成交不再弹", async () => {
    await renderSubscribed();
    pushFills([], true);
    pushFills([wireFill(1)]);
    pushFills([wireFill(1)], true);
    pushFills([wireFill(1)]);
    expect(systemNotifications.show).toHaveBeenCalledOnce();
  });

  it("本账户被强平按强平文案弹；成交通知关掉时强平照弹", async () => {
    await renderSubscribed();
    pushFills([], true);
    act(() => setBackgroundFillNotificationsEnabled(false));
    pushFills([
      wireFill(5, "BTC"),
      wireFill(0, "xyz:TSLA", {
        liquidation: { liquidatedUser: ALICE, markPx: "1", method: "market" },
      }),
    ]);
    expect(systemNotifications.show.mock.calls).toEqual([
      [
        {
          title: "Position liquidated",
          body: "Your xyz:TSLA position was liquidated",
          route: "/trade/xyz:TSLA",
        },
      ],
    ]);
  });

  it("点通知 → 导航到通知带的路由；卸载退订", async () => {
    const view = render(subject());
    await waitFor(() => expect(activate).toBeDefined());
    activate?.("/trade/BTC");
    expect(navigate).toHaveBeenCalledWith("/trade/BTC");
    view.unmount();
    expect(activate).toBeUndefined();
  });

  it("切开关不重订阅（去重表不丢，旧成交不重弹）", async () => {
    await renderSubscribed();
    pushFills([wireFill(1)], true);
    act(() => setBackgroundFillNotificationsEnabled(false));
    act(() => setBackgroundFillNotificationsEnabled(true));
    pushFills([wireFill(1)]);
    expect(fakeSubscriptionClient.opened).toEqual([`userFills:${ALICE}`]);
    expect(systemNotifications.show).not.toHaveBeenCalled();
  });

  it("壳没有系统通知能力（web）就不订阅", async () => {
    install(null);
    render(subject());
    await act(() => Promise.resolve());
    expect(fakeSubscriptionClient.opened).toEqual([]);
  });
});
