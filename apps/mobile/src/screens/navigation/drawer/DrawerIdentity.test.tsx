// 抽屉身份区（SIGLA-2353）：关着不订阅数据；右上角 ⋯ 账户 sheet（AccountsSheet）（ADR-0286 §3-1 2026-11-20 第三次修订）；
// 未登录整块拉登录；身份块点进个人资料。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createTestUserRuntime,
  testUserProfile,
  TestUserRuntimeProvider,
} from "@sigla/users/testing";

import { DrawerIdentity } from "./DrawerIdentity";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ADDRESS = "0x1111111111111111111111111111111111112222";

const mocks = vi.hoisted(() => ({
  branch: "authed" as "pending" | "guest" | "authed",
  profileReads: 0,
  profile: null as null | { username: string | null; displayName: string | null },
  accounts: [] as Array<{ address: string; nickname?: string; lastUsedAt: number }>,
  requestLogin: vi.fn(),
  onNavigate: vi.fn(),
  open: vi.fn(),
  navigate: null as null | ((href: unknown) => void),
}));

// 账户 sheet 本身（切换 / 添加 / 详情 / 前置闸 / 触感）在 AccountsSheet.test 里验，这里只验抽屉怎么接它。
vi.mock("../../settings/account/AccountsSheet", () => ({
  useAccountsSheet: ({ navigate }: { navigate: (href: unknown) => void }) => {
    mocks.navigate = navigate;
    return { open: mocks.open };
  },
  AccountsSheetHost: "AccountsSheetHost",
}));

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@lingui/react", () => {
  const translate = (
    descriptor: string | { id: string; message?: string; values?: Record<string, string> },
  ) => {
    if (typeof descriptor === "string") return descriptor;
    const text = descriptor.message ?? descriptor.id;
    return text.replace(/\{(\w+)\}/g, (_m, key: string) => descriptor.values?.[key] ?? "");
  };
  return { useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});
vi.mock("../../../platform/auth/AuthGate", () => ({
  AuthGate: ({
    pending,
    guest,
    authed,
  }: {
    pending: ReactNode;
    guest: ReactNode;
    authed: (address: string) => ReactNode;
  }) => (mocks.branch === "pending" ? pending : mocks.branch === "guest" ? guest : authed(ADDRESS)),
  useAuthedWalletIdentity: () => ({ address: ADDRESS, loginMethod: "local" }),
}));
vi.mock("../../../platform/auth/loginIdentity", () => ({
  deriveWalletDisplayName: () => "Wallet name",
}));
vi.mock("../../../platform/auth/useActiveSavedAccount", () => ({
  useSavedAccounts: () => ({ accounts: mocks.accounts, activeAddress: ADDRESS }),
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    text3: "text3",
    mutedForeground: "muted",
  }),
}));
vi.mock("../../../platform/trading-write-intent/accountGate", () => ({
  useAccountGate: () => ({ requestLogin: mocks.requestLogin, requestTradingAccess: vi.fn() }),
}));
vi.mock("../../traders/profile/useMyProfileHref", () => ({
  useMyProfileHref: (address: string) => `/my-profile/${address}`,
}));
vi.mock("../../../ui", () => ({
  Blockie: "Blockie",
  Icon: "Icon",
  Skeleton: "Skeleton",
  SkeletonBlocks: ({ children }: { children: ReactNode }) =>
    createElement("SkeletonBlocks", null, children),
  useLongPressCopyAddress: () => ({
    onLongPress: vi.fn(),
    accessibilityHint: "Long press to copy address",
  }),
}));
vi.mock("../../users/UserAvatar", () => ({ UserAvatar: "UserAvatar" }));

let renderer: ReturnType<typeof createRoot> | null = null;

async function renderIdentity(active: boolean): Promise<TestInstance> {
  renderer = createRoot();
  // 真 `useUserProfile` 读假资料会话；`profileReads` 数会话替身的 `readProfile` 调用（= 资料读订阅真的发了请求）。
  const profile = mocks.profile;
  const users = createTestUserRuntime({
    ...(profile === null ? {} : { profile: testUserProfile(profile) }),
    session: {
      readProfile: () => {
        mocks.profileReads += 1;
        return profile === null
          ? new Promise<never>(() => undefined)
          : Promise.resolve(testUserProfile(profile));
      },
    },
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    renderer?.render(
      <QueryClientProvider client={client}>
        <TestUserRuntimeProvider runtime={users}>
          <DrawerIdentity active={active} onNavigate={mocks.onNavigate} />
        </TestUserRuntimeProvider>
      </QueryClientProvider>,
    ),
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  return renderer.container;
}

function byTestId(container: TestInstance, testID: string): TestInstance {
  return container.queryAll((node) => node.props.testID === testID)[0]!;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.profileReads = 0;
  mocks.profile = null;
  mocks.branch = "authed";
  mocks.accounts = [{ address: ADDRESS, nickname: "Main", lastUsedAt: 3 }];
  mocks.navigate = null;
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = null;
});

describe("DrawerIdentity", () => {
  it("抽屉关着（active=false）：不出身份区，一个资料读都不订阅", async () => {
    const container = await renderIdentity(false);

    expect(byTestId(container, "drawer-identity-skeleton")).toBeDefined();
    expect(mocks.profileReads).toBe(0);
  });

  it("已登录：身份区头像 52（稿 `mobile-drawer`），名字 + @username，整块点进本人交易员页", async () => {
    mocks.profile = { username: "ziyi", displayName: "Ziyi" };
    const container = await renderIdentity(true);

    const identity = byTestId(container, "drawer-identity");
    expect(identity.props.accessibilityLabel).toBe("Ziyi, @ziyi");
    expect(identity.queryAll((node) => node.type === "UserAvatar")).toHaveLength(1);
    expect(identity.queryAll((node) => node.type === "UserAvatar")[0]?.props.size).toBe(52);
    await act(async () => identity.props.onPress());
    expect(mocks.onNavigate).toHaveBeenCalledWith(`/my-profile/${ADDRESS}`);
  });

  it("未设 username：第二行出短地址，不把名字再写一遍", async () => {
    const container = await renderIdentity(true);

    const identity = byTestId(container, "drawer-identity");
    const texts = identity.queryAll((node) => node.type === "Text").map((node) => node.children[0]);
    expect(texts).toEqual(["Wallet name", "0x1111…2222"]);
  });

  it("右上角只有 ⋯，不放「另一个账户」快切头像（多账户时也不放）", async () => {
    mocks.accounts = [
      { address: ADDRESS, nickname: "Main", lastUsedAt: 3 },
      { address: "0xbbbb", nickname: "Other", lastUsedAt: 2 },
    ];
    const container = await renderIdentity(true);

    expect(byTestId(container, "drawer-quick-switch")).toBeUndefined();
    expect(byTestId(container, "drawer-accounts")).toBeDefined();
  });

  it("⋯ 拉账户 sheet；sheet 里的推页走抽屉的 onNavigate（推完再归位）", async () => {
    const container = await renderIdentity(true);

    expect(container.queryAll((node) => node.type === "AccountsSheetHost")).toHaveLength(1);
    await act(async () => byTestId(container, "drawer-accounts").props.onPress());
    expect(mocks.open).toHaveBeenCalledTimes(1);
    mocks.navigate?.("/wallet/add");
    expect(mocks.onNavigate).toHaveBeenCalledWith("/wallet/add");
  });

  it("未登录：整块「登录 / 创建账户」拉登录", async () => {
    mocks.branch = "guest";
    const container = await renderIdentity(true);

    const guest = byTestId(container, "drawer-identity-guest");
    expect(guest.props.accessibilityLabel).toBe("Log in or create account");
    await act(async () => guest.props.onPress());
    expect(mocks.requestLogin).toHaveBeenCalledTimes(1);
  });
});
