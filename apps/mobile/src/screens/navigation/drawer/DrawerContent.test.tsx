// 抽屉内容（SIGLA-2353）：两套条目集（已登录五主区 + 一条底部 / 未登录只剩探索 + 设置）、条目推页并按曳光弹时序收抽屉。
import { act } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DrawerContent } from "./DrawerContent";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  branch: "authed" as "pending" | "guest" | "authed",
  calls: [] as string[],
  activity: { pendingSignRequests: 0, unreadNotifications: 0, hasActivity: false },
}));

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
vi.mock("@lingui/react", async () => {
  const { createElement } = await import("react");
  const translate = (
    descriptor: string | { id: string; message?: string; values?: Record<string, unknown> },
  ) => {
    if (typeof descriptor === "string") return descriptor;
    const text = descriptor.message ?? descriptor.id;
    return text.replace(/\{(\w+)\}/g, (_m, key: string) => String(descriptor.values?.[key] ?? ""));
  };
  // `<Plural>` 经 macro 编成 `<Trans message="{count, plural, one {…} other {…}}" values={{count}} />`；
  // 这里只解析复数这一种 ICU，够断言横幅的单复数文案。
  const ICU_PLURAL = /\{(\w+),\s*plural,\s*one \{([^}]*)\}\s*other \{([^}]*)\}\}/;
  return {
    useLingui: () => ({ t: translate, _: translate, i18n: { _: translate } }),
    Trans: ({ message, values }: { message?: string; values?: Record<string, unknown> }) => {
      const match = message === undefined ? null : ICU_PLURAL.exec(message);
      if (match === null || message === undefined) return null;
      const [, key, one, other] = match;
      const count = Number(values?.[key as string] ?? 0);
      return createElement(
        "PluralText",
        null,
        (count === 1 ? (one as string) : (other as string)).replace("#", String(count)),
      );
    },
    Plural: ({ value, one, other }: { value: number; one: string; other: string }) =>
      createElement("PluralText", null, (value === 1 ? one : other).replace("#", String(value))),
  };
});
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: (href: string) => mocks.calls.push(`push ${href}`) }),
}));
vi.mock("../../../platform/auth/AuthGate", () => ({
  useAuthGateBranch: () => ({ kind: mocks.branch, address: "0xabc" }),
}));
vi.mock("../../../platform/navigation/drawer/drawerController", () => ({
  closeDrawerAfterPush: () => mocks.calls.push("close-after-push"),
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "text3", short: "short" }),
}));
vi.mock("./drawerPerfProbe", () => ({
  cycleDrawerPerfMode: vi.fn(),
  useDrawerPerfMode: () => "off",
}));
vi.mock("./DrawerIdentity", () => ({ DrawerIdentity: "DrawerIdentity" }));
// 「我」页落点的分流归 useMyProfileHref 自己的用例；这里只看行把它的结果原样推出去。
vi.mock("../../traders/profile/useMyProfileHref", () => ({
  useMyProfileHref: (address: string) => `/my-profile/${address}`,
}));
vi.mock("./useDrawerActivity", () => ({ useDrawerActivity: () => mocks.activity }));
vi.mock("../../../ui", () => ({ Icon: "Icon" }));

const ROW_TEST_ID = /^drawer-row-[a-z]+$/;

function rowNodes(renderer: ReturnType<typeof createRoot>) {
  return renderer.container
    .queryAll((node) => ROW_TEST_ID.test(String(node.props.testID ?? "")))
    .map((node) => node.props.testID as string);
}

function row(renderer: ReturnType<typeof createRoot>, testID: string) {
  return renderer.container.queryAll((node) => node.props.testID === testID)[0]!;
}

beforeEach(() => {
  mocks.activity = { pendingSignRequests: 0, unreadNotifications: 0, hasActivity: false };
});

describe("DrawerContent", () => {
  it("已登录：五条主区 + 一条底部齐全", async () => {
    mocks.branch = "authed";
    const renderer = createRoot();
    await act(async () => renderer.render(<DrawerContent active />));

    expect(rowNodes(renderer)).toEqual([
      "drawer-row-profile",
      "drawer-row-strategies",
      "drawer-row-earn",
      "drawer-row-leaderboard",
      "drawer-row-history",
      "drawer-row-referrals",
      "drawer-row-settings",
    ]);
    await act(async () => renderer.unmount());
  });

  it("未登录：只剩探索与设置", async () => {
    mocks.branch = "guest";
    const renderer = createRoot();
    await act(async () => renderer.render(<DrawerContent active />));

    expect(rowNodes(renderer)).toEqual([
      "drawer-row-earn",
      "drawer-row-leaderboard",
      "drawer-row-settings",
    ]);
    await act(async () => renderer.unmount());
  });

  it.each([
    ["drawer-row-profile", "/my-profile/0xabc"],
    ["drawer-row-strategies", "/strategies"],
    ["drawer-row-earn", "/earn"],
    ["drawer-row-leaderboard", "/leaderboard"],
    ["drawer-row-history", "/history"],
    ["drawer-row-referrals", "/referrals"],
    ["drawer-row-settings", "/preferences"],
  ])("%s 先 push %s，再登记推完归位（ADR-0286 §6 第 5 条）", async (testID, href) => {
    mocks.branch = "authed";
    mocks.calls = [];
    const renderer = createRoot();
    await act(async () => renderer.render(<DrawerContent active />));

    await act(async () => row(renderer, testID).props.onPress());
    expect(mocks.calls).toEqual([`push ${href}`, "close-after-push"]);
    await act(async () => renderer.unmount());
  });

  // 待签名横幅（§3-2）：有待签请求才出现、显示数量、点了进 sign-requests；没有时整块不渲染。
  it("有 2 条待签请求：横幅出现并带数量，点了先 push sign-requests 再登记推完归位", async () => {
    mocks.branch = "authed";
    mocks.calls = [];
    mocks.activity = { pendingSignRequests: 2, unreadNotifications: 0, hasActivity: true };
    const renderer = createRoot();
    await act(async () => renderer.render(<DrawerContent active />));

    const banner = row(renderer, "drawer-sign-requests");
    expect(banner).toBeDefined();
    expect(
      renderer.container.queryAll((node) => node.type === "PluralText").map((n) => n.children[0]),
    ).toContain("2 requests to sign");

    await act(async () => banner.props.onPress());
    expect(mocks.calls).toEqual(["push /sign-requests", "close-after-push"]);
    await act(async () => renderer.unmount());
  });

  it("只有 1 条待签请求：文案用单数", async () => {
    mocks.branch = "authed";
    mocks.activity = { pendingSignRequests: 1, unreadNotifications: 0, hasActivity: true };
    const renderer = createRoot();
    await act(async () => renderer.render(<DrawerContent active />));

    expect(
      renderer.container.queryAll((node) => node.type === "PluralText").map((n) => n.children[0]),
    ).toContain("1 request to sign");
    await act(async () => renderer.unmount());
  });

  it("没有待签请求：横幅完全不渲染（不占位置）", async () => {
    mocks.branch = "authed";
    const renderer = createRoot();
    await act(async () => renderer.render(<DrawerContent active />));

    expect(row(renderer, "drawer-sign-requests")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("未登录：即便有待签计数也不出横幅", async () => {
    mocks.branch = "guest";
    mocks.activity = { pendingSignRequests: 2, unreadNotifications: 3, hasActivity: true };
    const renderer = createRoot();
    await act(async () => renderer.render(<DrawerContent active />));

    expect(row(renderer, "drawer-sign-requests")).toBeUndefined();
    await act(async () => renderer.unmount());
  });
});
