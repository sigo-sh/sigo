import { act, type ReactNode } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EarnScreen } from "./EarnScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  const match = matches[0];
  if (matches.length !== 1 || match === undefined) {
    throw new Error(`Expected one testID ${testID}, received ${matches.length}`);
  }
  return match;
}

const mocks = vi.hoisted(() => ({
  params: {} as { tab?: string | string[] },
  setParams: vi.fn(),
}));

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("react-native-reanimated", async () =>
  (await import("../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("react-native-pager-view", async () =>
  (await import("../../../__mocks__/pagerViewMock")).createPagerViewMock(),
);
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (message: { message?: string; id?: string } | string) =>
      typeof message === "string" ? message : (message.message ?? message.id ?? ""),
  }),
}));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => mocks.params,
  useRouter: () => ({ setParams: mocks.setParams }),
}));
vi.mock("../../platform/navigation/ScreenDemandBoundary", () => ({
  ScreenDemandBoundary: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../platform/navigation/ScreenErrorBoundary", () => ({
  ScreenErrorBoundary: ({ children }: { children: ReactNode }) => children,
}));
// 子 tab 屏体各自有组件测试，这里只断言「挂的是谁」。
vi.mock("./lend/EarnTab", () => ({ EarnTab: "EarnTab" }));
vi.mock("./vaults/browse/VaultTab", () => ({ VaultTab: "VaultTab" }));
vi.mock("./staking/StakingTab", () => ({ StakingTab: "StakingTab" }));
vi.mock("../leaderboard/LeaderboardTab", () => ({ LeaderboardTab: "LeaderboardTab" }));
vi.mock("../../ui", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    Screen: "Screen",
    // 原生导航栏（`Stack.Screen` options）在单测里画不出来：替身把标题落成 prop、sub 行照常画。
    Header: ({ title, sub }: { title: string; sub: ReactNode }) =>
      React.createElement("Header", { title }, sub),
    LineTabs: ({
      options,
      value,
      onChange,
      testID,
    }: {
      options: readonly { value: string; label: string }[];
      value: string;
      onChange: (value: string) => void;
      testID: string;
    }) =>
      React.createElement(
        "View",
        null,
        options.map((option) =>
          React.createElement(
            "Pressable",
            {
              key: option.value,
              testID: `${testID}-${option.value}`,
              accessibilityState: { selected: option.value === value },
              onPress: () => onChange(option.value),
            },
            option.label,
          ),
        ),
      ),
    // 横滑两件用真件：页的挂载窗口与「只有提交的子 tab 挂真实内容」是本文件的断言对象。
    ...(await vi.importActual("../../ui/infra/swipe-pager/SwipePager")),
    ...(await vi.importActual("../../ui/infra/swipe-pager/useSwipeTabsPager")),
  };
});

async function renderScreen(params: { tab?: string | string[] }): Promise<Root> {
  mocks.params = params;
  const renderer = createRoot();
  await act(async () => renderer.render(<EarnScreen />));
  return renderer;
}

function selectedTab(renderer: Root): string | undefined {
  const selected = renderer.container.queryAll(
    (element) =>
      typeof element.props.testID === "string" &&
      element.props.testID.startsWith("earn-tab-") &&
      (element.props.accessibilityState as { selected?: boolean } | undefined)?.selected === true,
  );
  return selected.map((element) => element.props.testID as string).join(",");
}

function mountedBodies(renderer: Root): string[] {
  return renderer.container
    .queryAll((element) => ["EarnTab", "VaultTab", "StakingTab"].includes(String(element.type)))
    .map((element) => String(element.type));
}

describe("EarnScreen（SIGLA-1045）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("三个子 tab 按稿序作导航栏 sub 行，标题走原生导航栏（SIGLA-2081 push 页）", async () => {
    const renderer = await renderScreen({});

    const tabs = renderer.container
      .queryAll(
        (element) =>
          typeof element.props.testID === "string" && element.props.testID.startsWith("earn-tab-"),
      )
      .map((element) => element.props.testID as string);
    expect(tabs).toEqual(["earn-tab-earn", "earn-tab-vaults", "earn-tab-staking"]);
    const header = renderer.container.queryAll((element) => String(element.type) === "Header");
    expect(header.map((element) => element.props.title)).toEqual(["Earn"]);
    await act(async () => renderer.unmount());
  });

  it.each([
    ["earn", "EarnTab"],
    ["vaults", "VaultTab"],
    ["staking", "StakingTab"],
  ])("参数 tab=%s：选中该子 tab，且只挂载 %s", async (tab, body) => {
    const renderer = await renderScreen({ tab });

    expect(selectedTab(renderer)).toBe(`earn-tab-${tab}`);
    expect(mountedBodies(renderer)).toEqual([body]);
    await act(async () => renderer.unmount());
  });

  it.each([
    ["缺省", {}],
    ["未知值", { tab: "bots" }],
    ["leaderboard 已是一级路由", { tab: "leaderboard" }],
    ["旧 /earn 大写形态", { tab: "Vault" }],
  ])("%s参数回落 earn", async (_label, params) => {
    const renderer = await renderScreen(params);

    expect(selectedTab(renderer)).toBe("earn-tab-earn");
    expect(mountedBodies(renderer)).toEqual(["EarnTab"]);
    await act(async () => renderer.unmount());
  });

  it("点子 tab 只写 URL 参数，不另存 state", async () => {
    const renderer = await renderScreen({ tab: "earn" });

    await act(async () => {
      getByTestId(renderer.container, "earn-tab-staking").props.onPress();
    });

    expect(mocks.setParams).toHaveBeenCalledWith({ tab: "staking" });
    // 参数没变（假路由不回写）⇒ 屏上仍是 earn：选中态只认 URL。
    expect(selectedTab(renderer)).toBe("earn-tab-earn");
    await act(async () => renderer.unmount());
  });

  it("横滑（SIGLA-1097）：邻页在场但只挂已提交子 tab 的内容；落定只写 URL 参数", async () => {
    const renderer = await renderScreen({ tab: "vaults" });

    // 选中 ±1 三页壳都在，真实内容只有 vaults（拖拽途中露出的邻页不发数据读）。
    for (const page of ["earn", "vaults", "staking"]) {
      expect(getByTestId(renderer.container, `earn-page-${page}`)).toBeDefined();
    }
    expect(mountedBodies(renderer)).toEqual(["VaultTab"]);

    await act(async () => {
      getByTestId(renderer.container, "earn-pager").props.onPageSelected({
        nativeEvent: { position: 2 },
      });
    });

    expect(mocks.setParams).toHaveBeenCalledWith({ tab: "staking" });
    await act(async () => renderer.unmount());
  });
});
