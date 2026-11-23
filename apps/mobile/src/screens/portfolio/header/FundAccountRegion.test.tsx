// 首页 Fund your account 引导卡（SIGLA-1405）—— 断言四种不显示态（未登录 / 未知 / 加载中 /
// 大于零）+ 一种显示态（已登录且已知为零）；Deposit 跳收款屏 `/receive`（资金入口硬门在那里，SIGLA-1483）。
import { act, createElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { FundAccountRegion } from "./FundAccountRegion";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (descriptor: { message?: string } | string) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? ""),
  }),
}));

const push = vi.fn();
vi.mock("expo-router", () => ({ useRouter: () => ({ push }) }));
vi.mock("../../../ui", async () => ({
  ...(await vi.importActual("../../../ui/primitives/card/Card")),
  Button: ({
    children,
    ...props
  }: {
    children: ReactNode;
    testID?: string;
    onPress?: () => void;
  }) => createElement("Button", props, createElement("Text", null, children)),
}));

const ADDRESS = "0x0000000000000000000000000000000000dead" as `0x${string}`;

function queryByTestId(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === testID)[0];
}

async function renderRegion(props: {
  address?: `0x${string}`;
  totalEquityUsdc?: string;
  isLoading?: boolean;
}) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(
      <FundAccountRegion
        address={props.address}
        overview={{ totalEquityUsdc: props.totalEquityUsdc } as never}
        isLoading={props.isLoading ?? false}
      />,
    ),
  );
  return renderer;
}

describe("首页 Fund your account 引导卡（SIGLA-1405）", () => {
  it("未登录时不渲染", async () => {
    const renderer = await renderRegion({ address: undefined, totalEquityUsdc: "0" });
    expect(queryByTestId(renderer.container, "home-fund-account")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("Total Equity 未知时不渲染", async () => {
    const renderer = await renderRegion({ address: ADDRESS, totalEquityUsdc: undefined });
    expect(queryByTestId(renderer.container, "home-fund-account")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("加载中时不渲染（不占位）", async () => {
    const renderer = await renderRegion({
      address: ADDRESS,
      totalEquityUsdc: "0",
      isLoading: true,
    });
    expect(queryByTestId(renderer.container, "home-fund-account")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("Total Equity 大于零时不渲染", async () => {
    const renderer = await renderRegion({ address: ADDRESS, totalEquityUsdc: "12.34" });
    expect(queryByTestId(renderer.container, "home-fund-account")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("已登录且 Total Equity 已知为零时渲染，点 Deposit 跳收款屏", async () => {
    const renderer = await renderRegion({ address: ADDRESS, totalEquityUsdc: "0" });
    expect(queryByTestId(renderer.container, "home-fund-account")).toBeDefined();
    const deposit = queryByTestId(renderer.container, "home-fund-account-deposit");
    expect(deposit).toBeDefined();
    await act(async () => deposit?.props.onPress());
    expect(push).toHaveBeenCalledWith("/receive");
    await act(async () => renderer.unmount());
  });

  it("零值的等价字符串形式（BigNumber 判断，不经 Number）也渲染", async () => {
    const renderer = await renderRegion({ address: ADDRESS, totalEquityUsdc: "0.00" });
    expect(queryByTestId(renderer.container, "home-fund-account")).toBeDefined();
    await act(async () => renderer.unmount());
  });
});
