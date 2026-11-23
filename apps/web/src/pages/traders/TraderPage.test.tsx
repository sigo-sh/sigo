/**
 * 交易员页（SIGLA-2110）：任意地址都有页面。
 * 重点：命中公开用户 → replace 到个人主页；否则匿名页头（榜单名 / Not on Sigla / 排名 / 首笔成交）；
 * 反查失败仍按匿名展示（不把网络错误伪装成「这个地址是某人」）；非法地址给错误页。
 */
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { leaderboardRuntimeSlot, type LeaderboardPerformance } from "@sigla/leaderboard";
import { createTestLeaderboardRuntime, LeaderboardRow } from "@sigla/leaderboard/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import type { PublicUserProfile, PublicUserSource } from "@sigla/users";
import { createTestPublicUserSource } from "@sigla/users/testing";

import { TraderPage } from "./TraderPage";

const ADDRESS = "0x3b58a1d9000000000000000000000000000000a1";

const state = vi.hoisted(() => ({
  address: "0x3b58a1d9000000000000000000000000000000a1",
  // 真 `usePublicUserByAddress` 读的 source（替身 API：地址 → 公开用户 / null / Error）。
  source: null as PublicUserSource | null,
  firstFillAt: undefined as number | undefined,
  navigate: vi.fn(),
  trading: null as null | {
    address: string;
    isSelf: boolean;
    onlyYou: boolean;
    emptyVariant: "user" | "address";
  },
}));

vi.mock("@/platform/routing/useNavigate", () => ({ useNavigate: () => state.navigate }));
vi.mock("@/platform/users/publicUserSource", () => ({ publicUserSource: () => state.source }));
vi.mock("@/account", () => ({
  PublicUserAvatar: () => null,
  AnonymousTraderAvatar: () => <div data-testid="trader-avatar" />,
}));
vi.mock("../users/profile/ProfileTrading", () => ({
  ProfileTrading: (props: {
    address: string;
    isSelf: boolean;
    onlyYou: boolean;
    emptyVariant: "user" | "address";
  }) => {
    state.trading = props;
    return <div data-testid="profile-trading" />;
  },
}));
vi.mock("./profile/TraderActions", () => ({
  TraderActions: () => <div data-testid="trader-actions" />,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to: _to,
    params: _params,
    ...rest
  }: {
    children: React.ReactNode;
    to?: string;
    params?: unknown;
  }) => (
    <a href="#x" {...rest}>
      {children}
    </a>
  ),
  useParams: () => ({ address: state.address, locale: "en-US" }),
}));

const PUBLIC_USER: PublicUserProfile = {
  userId: "u1",
  username: "leo",
  displayName: "Leo",
  avatar: { kind: "preset", id: "default" },
  bio: null,
  joinedAt: "2026-01-05T00:00:00Z",
  followerCount: 0,
  followingCount: 0,
};

function leaderboardRow(address: string, displayName: string | null): LeaderboardRow {
  const perf: LeaderboardPerformance = {
    pnl: new BigNumber(100),
    roi: new BigNumber(0.1),
    volume: new BigNumber(1000),
  };
  return new LeaderboardRow({
    sourceIndex: 0,
    address: address as Address,
    displayName,
    accountValue: new BigNumber(1000),
    performances: { day: perf, week: perf, month: perf, allTime: perf },
  });
}

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});
beforeEach(() => {
  state.address = ADDRESS;
  state.source = createTestPublicUserSource();
  state.firstFillAt = undefined;
  state.trading = null;
  state.navigate.mockClear();
});

/**
 * 真 `usePublicUserByAddress`（替身 source）+ 真 `useLeaderboard` / `useLeaderboardTraderRank`（fake leaderboard
 * runtime）+ 真 `useFirstFillAt`（fake perps runtime 的 `userFillsByTime` 回 `state.firstFillAt` 一笔，未摆 = 无成交）。
 * `rows` 不给 = 榜单读永远在路上。
 */
const view = (rows?: readonly LeaderboardRow[]) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(leaderboardRuntimeSlot, createTestLeaderboardRuntime({ rows })),
          bindRuntime(
            perpsRuntimeSlot,
            createTestPerpsRuntime({
              info: {
                userFillsByTime: () =>
                  state.firstFillAt === undefined ? [] : [{ coin: "BTC", time: state.firstFillAt }],
              },
            }),
          ),
        ]}
      >
        <I18nProvider i18n={i18n}>
          <TraderPage />
        </I18nProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );

describe("TraderPage", () => {
  it("非法地址给明确错误页，不读身份也不渲染交易区", () => {
    state.address = "0x1234";
    view();
    expect(screen.getByTestId("trader-link-error")).not.toBeNull();
    expect(screen.queryByTestId("profile-trading")).toBeNull();
    expect(state.navigate).not.toHaveBeenCalled();
  });

  it("命中公开用户时 replace 到同一交易员的个人主页，不渲染匿名页", async () => {
    state.source = createTestPublicUserSource({ addresses: { [ADDRESS]: PUBLIC_USER } });
    view();
    await waitFor(() => {
      expect(state.navigate).toHaveBeenCalledWith("/users/u1", { replace: true });
    });
    expect(screen.getByTestId("trader-loading")).not.toBeNull();
    expect(screen.queryByTestId("trader-card")).toBeNull();
  });

  it("匿名地址展示榜单名、Not on Sigla、可复制地址、排名与首笔成交，并接上交易区", async () => {
    state.firstFillAt = Date.UTC(2025, 0, 15);
    view([leaderboardRow(ADDRESS, "Lao Gan Ma")]);
    // 反查落定（null = 匿名）且榜单读落定后才有榜单名。
    await waitFor(() => {
      expect(screen.getByTestId("trader-name").textContent).toBe("Lao Gan Ma");
    });
    expect(screen.getByTestId("trader-not-on-sigla").textContent).toBe("Not on Sigla");
    expect(screen.getByTestId("trader-copy-address").textContent).toContain("0x3b58…00a1");
    expect(screen.getByTestId("trader-rank").textContent).toContain("#1");
    await waitFor(() => {
      expect(screen.getByTestId("trader-first-trade").textContent).toContain("Jan 2025");
    });
    expect(screen.getByTestId("trader-actions")).not.toBeNull();
    expect(state.trading).toMatchObject({
      address: ADDRESS,
      isSelf: false,
      onlyYou: false,
      emptyVariant: "address",
    });
  });

  it("不榜单时标题回退短地址；反查失败仍按匿名展示", async () => {
    state.source = createTestPublicUserSource({
      addresses: { [ADDRESS]: new Error("lookup failed") },
    });
    view([]);
    expect((await screen.findByTestId("trader-name")).textContent).toBe("0x3b58…00a1");
    expect(screen.queryByTestId("trader-rank")).toBeNull();
    expect(screen.queryByTestId("trader-first-trade")).toBeNull();
    expect(screen.getByTestId("profile-trading")).not.toBeNull();
  });
});
