// 搜索输入框 `SearchField` 的形态 / 槽位用例。sheet 内外同一件，输入本体固定是 `Input`，由「绑的是
// Input」一条钉住；Input 按宿主切换本体（ADR-0176）由 Input.test.tsx 钉，这里宿主恒为 sheet 外。
import { act, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { SearchField } from "./SearchField";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  TextInput: "TextInput",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
// macro 的 `t\`\`` 编译成 `useLingui()._(...)`，故替身挂在运行时包 `@lingui/react` 上。
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#6b7280" }),
}));

function render(node: ReactElement) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

function getInput(container: TestInstance): TestInstance {
  const matches = container.queryAll((element) => element.type === "TextInput");
  const match = matches[0];
  if (match === undefined) throw new Error("Missing input");
  return match;
}

function queryIcons(container: TestInstance, name: string): ReadonlyArray<TestInstance> {
  return container.queryAll(
    (element) => element.type === "Ionicons" && element.props.name === name,
  );
}

function queryClear(container: TestInstance): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === "markets-search-clear")[0];
}

describe("SearchField", () => {
  it("左放大镜常驻：空态与有值态都在", async () => {
    const empty = render(
      <SearchField placeholder="Search perpetual markets" value="" onChangeText={vi.fn()} />,
    );
    expect(queryIcons(empty.container, "search")).toHaveLength(1);
    await act(async () => empty.unmount());

    const filled = render(
      <SearchField placeholder="Search perpetual markets" value="BTC" onChangeText={vi.fn()} />,
    );
    expect(queryIcons(filled.container, "search")).toHaveLength(1);
    await act(async () => filled.unmount());
  });

  it("清除键只在有值时出现，按下即回到空态", async () => {
    const onChangeText = vi.fn();
    const empty = render(
      <SearchField
        placeholder="Search"
        value=""
        onChangeText={onChangeText}
        clearTestID="markets-search-clear"
      />,
    );
    expect(queryClear(empty.container)).toBeUndefined();
    await act(async () => empty.unmount());

    const filled = render(
      <SearchField
        placeholder="Search"
        value="BTC"
        onChangeText={onChangeText}
        clearTestID="markets-search-clear"
      />,
    );
    const clear = queryClear(filled.container);
    if (clear === undefined) throw new Error("Missing clear control");
    await act(async () => clear.props.onPress());
    // 清除接线归原语自己：调用方给什么 value 都回空串，不必各自实现一遍
    expect(onChangeText).toHaveBeenCalledWith("");
    await act(async () => filled.unmount());
  });

  it("形态：填充底 · 胶囊 · 恒定 gap 与内距（清除键出现不横向跳）", async () => {
    const empty = render(
      <SearchField placeholder="Search" value="" onChangeText={vi.fn()} className="flex-1" />,
    );
    const emptyView = empty.container.queryAll((e) => e.type === "View")[0];
    const emptyBox = String(emptyView?.props.className);
    await act(async () => empty.unmount());

    const filled = render(
      <SearchField placeholder="Search" value="B" onChangeText={vi.fn()} className="flex-1" />,
    );
    const filledBox = String(
      filled.container.queryAll((e) => e.type === "View")[0]?.props.className,
    );
    await act(async () => filled.unmount());

    expect(emptyBox).toContain("bg-fill-2");
    // 44pt 搜索框：胶囊（iOS 26+ 搜索框形状，ADR-0203 决策 5），不写在 className 里。
    expect(emptyView?.props.style).toEqual({ height: 44, borderRadius: 22 });
    expect(emptyBox).toContain("flex-1");
    // 两态的 gap / 内距逐字相同
    expect(filledBox).toBe(emptyBox);
  });

  it("读屏念得出：role=search + 可访问名取 placeholder，无需调用方写第二遍文案", async () => {
    const renderer = render(
      <SearchField
        placeholder="Search perpetual markets"
        testID="markets-search-input"
        value=""
        onChangeText={vi.fn()}
      />,
    );

    const input = getInput(renderer.container);
    expect(input.props.accessibilityRole).toBe("search");
    expect(input.props.accessibilityLabel).toBe("Search perpetual markets");
    expect(input.props.placeholder).toBe("Search perpetual markets");
    expect(input.props.testID).toBe("markets-search-input");
    await act(async () => renderer.unmount());
  });

  it("绑的是 Input：渲染出裸 TextInput，并拿到主题 placeholder 色", async () => {
    const renderer = render(<SearchField placeholder="Search" value="" onChangeText={vi.fn()} />);

    expect(getInput(renderer.container).props.placeholderTextColor).toBe("#6b7280");
    await act(async () => renderer.unmount());
  });

  it("键盘行为原样透传：autoCapitalize / returnKeyType / onSubmitEditing", async () => {
    const onSubmitEditing = vi.fn();
    const renderer = render(
      <SearchField
        placeholder="Search"
        value=""
        onChangeText={vi.fn()}
        autoCapitalize="characters"
        returnKeyType="done"
        onSubmitEditing={onSubmitEditing}
      />,
    );

    const input = getInput(renderer.container);
    expect(input.props.autoCapitalize).toBe("characters");
    expect(input.props.returnKeyType).toBe("done");
    // 搜索框恒不自动纠错，消费点不准各写各的
    expect(input.props.autoCorrect).toBe(false);
    await act(async () => input.props.onSubmitEditing());
    expect(onSubmitEditing).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it("autoCapitalize 默认 none", async () => {
    const renderer = render(<SearchField placeholder="Search" value="" onChangeText={vi.fn()} />);

    expect(getInput(renderer.container).props.autoCapitalize).toBe("none");
    await act(async () => renderer.unmount());
  });
});
