/**
 * 个人主页四态（SIGLA-2089）：本人 / 他人公开 / 他人未公开 / 本人未公开。
 * 重点是「谁能看到地址与交易表现」——他人未公开时根本不渲染交易表现区（也就不会读 HL）。
 */
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PublicUserProfile, PublicUserSource, UserProfile } from "@sigla/users";
import {
  createTestPublicUserSource,
  createTestUserRuntime,
  testUserProfile,
  TestUserRuntimeProvider,
  type TestUserRuntimeOptions,
} from "@sigla/users/testing";

import { PublicUserPage } from "./PublicUserPage";

const ADDRESS = "0x3b58a1d9000000000000000000000000000000aa";

const state = vi.hoisted(() => ({
  source: null as PublicUserSource | null,
  tradingProps: null as null | { address: string; isSelf: boolean; onlyYou: boolean },
}));

vi.mock("@/platform/shell/env", () => ({ isTestnet: true }));
vi.mock("@/platform/users/publicUserSource", () => ({ publicUserSource: () => state.source }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a href="#x">{children}</a>,
  useNavigate: () => vi.fn(),
  useParams: () => ({ locale: "en", userId: "u1" }),
}));
vi.mock("@/account", () => ({ PublicUserAvatar: () => null }));
vi.mock("./profile/ProfileActions", () => ({
  ProfileActions: () => <div data-testid="actions" />,
}));
vi.mock("./profile/ProfileTrading", () => ({
  ProfileTrading: (props: { address: string; isSelf: boolean; onlyYou: boolean }) => {
    state.tradingProps = props;
    return <div data-testid="trading" />;
  },
}));

const ORIGIN = "https://api.test";

const baseUser: PublicUserProfile = {
  userId: "u1",
  username: "leo",
  displayName: "Leo",
  avatar: { kind: "preset", id: "default" },
  bio: "HYPE maxi",
  joinedAt: "2026-01-05T00:00:00Z",
  followerCount: 1,
  followingCount: 2,
};

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});
beforeEach(() => {
  state.tradingProps = null;
});

/**
 * 真 `usePublicUserProfile`（替身 source 回 `user`）+ 真 `useUserSession` / `useUserProfile`（假资料会话；
 * 不给 `own` = 未登录）。公开主页读在一个微任务后落地，断言前等主页渲染出来。
 */
async function view(user: PublicUserProfile, own?: TestUserRuntimeOptions) {
  state.source = createTestPublicUserSource({ apiOrigin: ORIGIN, profiles: { u1: user } });
  const runtime = createTestUserRuntime(
    own === undefined ? {} : { ...own, snapshot: { apiOrigin: ORIGIN, ...own.snapshot } },
  );
  const result = render(
    <QueryClientProvider client={new QueryClient()}>
      <TestUserRuntimeProvider runtime={runtime}>
        <I18nProvider i18n={i18n}>
          <PublicUserPage />
        </I18nProvider>
      </TestUserRuntimeProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(result.getByTestId("profile-card")).toBeTruthy());
  return result;
}

/** 本人（userId u1）资料：`profile` 为资料读回值；`readProfile` 覆写读档行为（加载中 / 读失败）。 */
const self = (
  profile: Partial<UserProfile>,
  readProfile?: () => Promise<UserProfile>,
): TestUserRuntimeOptions => ({
  profile: testUserProfile({ userId: "u1", walletAddress: ADDRESS, ...profile }),
  ...(readProfile === undefined ? {} : { session: { readProfile } }),
});

describe("PublicUserPage", () => {
  it("他人公开：显示短地址与交易表现，不标仅你可见", async () => {
    const { getByTestId, queryByTestId } = await view({ ...baseUser, walletAddress: ADDRESS });
    expect(getByTestId("public-user-address").textContent).toContain("0x3b58");
    expect(getByTestId("trading")).toBeTruthy();
    expect(state.tradingProps).toMatchObject({ address: ADDRESS, isSelf: false, onlyYou: false });
    expect(queryByTestId("profile-stats-locked")).toBeNull();
  });

  it("他人未公开：占位，不渲染交易表现也不露地址", async () => {
    const { getByTestId, queryByTestId } = await view({ ...baseUser });
    expect(getByTestId("profile-stats-locked").textContent).toContain("@leo");
    expect(queryByTestId("trading")).toBeNull();
    expect(queryByTestId("public-user-address")).toBeNull();
  });

  it("本人未公开：仍见数据，标仅你可见，地址不挂在资料卡上", async () => {
    const { getByTestId, queryByTestId } = await view(
      { ...baseUser },
      self({ showTradingStats: false, bio: "mine" }),
    );
    await waitFor(() => expect(getByTestId("public-user-bio").textContent).toBe("mine"));
    expect(state.tradingProps).toMatchObject({ address: ADDRESS, isSelf: true, onlyYou: true });
    expect(getByTestId("trading")).toBeTruthy();
    expect(queryByTestId("public-user-address")).toBeNull();
    expect(getByTestId("public-user-bio").textContent).toBe("mine");
  });

  it("本人公开：地址上卡片，不标仅你可见", async () => {
    const { getByTestId } = await view(
      { ...baseUser },
      self({ showTradingStats: true, bio: null }),
    );
    await waitFor(() => expect(getByTestId("public-user-address")).toBeTruthy());
    expect(state.tradingProps).toMatchObject({ isSelf: true, onlyYou: false });
    expect(getByTestId("public-user-address")).toBeTruthy();
  });

  it("本人资料读档中：右栏给加载态", async () => {
    const { getByTestId, queryByTestId } = await view(
      { ...baseUser },
      self({}, () => new Promise<UserProfile>(() => undefined)),
    );
    expect(getByTestId("profile-trading-loading")).toBeTruthy();
    expect(queryByTestId("profile-stats-locked")).toBeNull();
  });

  it("本人资料没读到：不冒充对方未公开", async () => {
    const { queryByTestId } = await view(
      { ...baseUser },
      self({}, () => Promise.reject<UserProfile>(new Error("read failed"))),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(queryByTestId("profile-stats-locked")).toBeNull();
    expect(queryByTestId("trading")).toBeNull();
  });
});
