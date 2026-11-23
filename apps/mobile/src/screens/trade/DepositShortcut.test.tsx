// 下单卡 Available 旁充值入口的行为用例（SIGLA-598）——去处、可访问名称、命中区。
import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DepositShortcut } from "./DepositShortcut";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("react-native", () => ({ Pressable: "Pressable" }));
// 源码只从 ui 入口拿 Icon：替身入口，免得真身把全部原语（reanimated 等）拖进来（SIGLA-1692）。
vi.mock("../../ui", () => ({ Icon: "Ionicons" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "accent-color" }),
}));

function findByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

function renderShortcut(testID: string) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(<DepositShortcut testID={testID} coin="UBTC" />));
  return renderer;
}

describe("DepositShortcut", () => {
  beforeEach(() => {
    mocks.push.mockClear();
  });

  it("点击落到 /deposit push 路由并带上当前币（ADR-0147）", async () => {
    const renderer = renderShortcut("order-available-deposit");

    await act(async () =>
      findByTestId(renderer.container, "order-available-deposit").props.onPress(),
    );

    expect(mocks.push).toHaveBeenCalledExactlyOnceWith({
      pathname: "/deposit",
      params: { asset: "UBTC" },
    });

    await act(async () => renderer.unmount());
  });

  it("可访问名称说充值而非转账——glyph 是 ⇄，去处不是划转", async () => {
    const renderer = renderShortcut("spot-order-available-deposit");
    const button = findByTestId(renderer.container, "spot-order-available-deposit");

    expect(button.props.accessibilityRole).toBe("button");
    expect(button.props.accessibilityLabel).toBe("Deposit funds");
    // 稿给的 13px 远低于触控下限：padding 撑自身盒子（纵向唯一生效的那一半）+ hitSlop 补横向。
    // 只留 hitSlop 会被父行的文字高度吃掉，故两者都断言。
    expect(button.props.className).toContain("py-1");
    expect(button.props.hitSlop).toBeGreaterThan(0);

    await act(async () => renderer.unmount());
  });

  it("照稿用 ⇄ 字形与 accent 色", async () => {
    const renderer = renderShortcut("order-available-deposit");
    const icons = renderer.container.queryAll((element) => element.type === "Ionicons");

    expect(icons).toHaveLength(1);
    expect(icons[0]?.props.name).toBe("swap-horizontal-outline");
    expect(icons[0]?.props.color).toBe("accent-color");

    await act(async () => renderer.unmount());
  });
});
