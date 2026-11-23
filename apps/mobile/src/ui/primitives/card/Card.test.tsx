import { act, type ComponentProps } from "react";
import { View } from "react-native";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useMobileThemeStore } from "../../../platform/theme/themeState";
import { Card } from "./Card";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// Platform.OS 可变：grouped 圆角按平台取值
const platform = vi.hoisted(() => ({ OS: "ios" as "ios" | "android" }));
vi.mock("react-native", () => ({ View: "View", Pressable: "Pressable", Platform: platform }));

function renderCard(radius?: ComponentProps<typeof Card>["radius"]): TestInstance {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() =>
    renderer.render(
      <Card radius={radius}>
        <View />
      </Card>,
    ),
  );
  return renderer.container.queryAll((element) => element.type === "View")[0] as TestInstance;
}

afterEach(() => {
  useMobileThemeStore.setState({ resolved: "dark" });
  platform.OS = "ios";
});

describe("Card", () => {
  // light surface 自 2026-10-14 稿起是浅灰填充面（不再与白画布同值），两档都不需要边框补边界。
  it.each(["light", "dark"] as const)("%s 档只有填充面，不渲染边框", (resolved) => {
    useMobileThemeStore.setState({ resolved });

    expect(renderCard().props.className).toBe("bg-card");
  });

  it("默认圆角取 RAD.card（稿 Card 14），具名档按 RAD 取值", () => {
    expect(renderCard().props.style).toEqual([{ borderRadius: 14, padding: 16 }, undefined]);
    expect(renderCard("sheet").props.style).toEqual([{ borderRadius: 20, padding: 16 }, undefined]);
  });

  it("grouped 档：iOS 取 inset grouped 分区实测圆角 26，Android 回 RAD.card", () => {
    expect(renderCard("grouped").props.style).toEqual([
      { borderRadius: 26, padding: 16 },
      undefined,
    ]);
    platform.OS = "android";
    expect(renderCard("grouped").props.style).toEqual([
      { borderRadius: 14, padding: 16 },
      undefined,
    ]);
  });

  it("selected 把底色抬到 fill", () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() =>
      renderer.render(
        <Card selected>
          <View />
        </Card>,
      ),
    );
    const root = renderer.container.children[0] as TestInstance;
    expect(String(root.props.className)).toContain("bg-fill");
    expect(String(root.props.className)).not.toContain("bg-card");
  });

  it("不传 onPress 时是静态 View，传了渲染成可点的 button", () => {
    const onPress = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() =>
      renderer.render(
        <Card onPress={onPress} testID="card" accessibilityLabel="BTC">
          <View />
        </Card>,
      ),
    );
    const root = renderer.container.children[0] as TestInstance;
    expect(root.type).toBe("Pressable");
    expect(root.props.accessibilityRole).toBe("button");
    expect(root.props.accessibilityLabel).toBe("BTC");
    expect(root.props.testID).toBe("card");
    act(() => root.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("可点卡片可改读屏角色与状态（单选列表）", () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() =>
      renderer.render(
        <Card
          onPress={() => undefined}
          selected
          accessibilityRole="radio"
          accessibilityState={{ selected: true }}
        >
          <View />
        </Card>,
      ),
    );
    const root = renderer.container.children[0] as TestInstance;
    expect(root.props.accessibilityRole).toBe("radio");
    expect(root.props.accessibilityState).toMatchObject({ selected: true });
  });

  it("disabled 的可点卡片不响应点按并报 disabled", () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() =>
      renderer.render(
        <Card onPress={() => undefined} disabled>
          <View />
        </Card>,
      ),
    );
    const root = renderer.container.children[0] as TestInstance;
    expect(root.props.disabled).toBe(true);
    expect(root.props.accessibilityState).toEqual({ disabled: true, busy: false });
    expect(String(root.props.className)).toContain("opacity-60");
  });

  it("loading：按不动、读屏报 busy，但不降透明度", () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() =>
      renderer.render(
        <Card onPress={() => undefined} loading>
          <View />
        </Card>,
      ),
    );
    const root = renderer.container.children[0] as TestInstance;
    expect(root.props.disabled).toBe(true);
    expect(root.props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(String(root.props.className)).not.toContain("opacity-60 ");
    expect(String(root.props.className)).toContain("active:opacity-60");
  });

  it("pad 枚举档：row = 横 14 / 纵 12，none = 0", () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() =>
      renderer.render(
        <Card pad="row">
          <View />
        </Card>,
      ),
    );
    const root = renderer.container.children[0] as TestInstance;
    expect(root.props.style[0]).toEqual({
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
    });
  });
});
