import { act, type ReactElement } from "react";
import { Text } from "react-native";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { SheetScopeContext, type SheetScope } from "../../infra/sheet/sheetScope";
import { BottomActionBar } from "./BottomActionBar";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 34, left: 0 }),
}));

function render(node: ReactElement): Root {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

function bar(renderer: Root): TestInstance {
  const root = renderer.container.queryAll((element) => element.props.testID === "bar")[0];
  expect(root).toBeDefined();
  return root as TestInstance;
}

/** 栏的直接子节点（split 下是每格的等分槽，stack 下是调用方原样的子项）。 */
function slots(renderer: Root): TestInstance[] {
  return bar(renderer).children.filter((child): child is TestInstance => typeof child !== "string");
}

function texts(node: TestInstance): string[] {
  return node.queryAll((element) => element.type === "Text").map((t) => t.children.join(""));
}

describe("BottomActionBar", () => {
  it("底部内边距 = home indicator 安全区 + 12，testID 落根", () => {
    const renderer = render(
      <BottomActionBar testID="bar">
        <Text>Go</Text>
      </BottomActionBar>,
    );
    expect(bar(renderer).props.style).toEqual({ paddingBottom: 46 });
  });

  it("原生 sheet 内：底安全区归 TrueSheet（insetAdjustment automatic），只留 12 呼吸位，不双算", () => {
    const scope: SheetScope = {
      id: "sheet",
      cancel: vi.fn(),
      claimScrollable: () => vi.fn(),
      publishHeader: () => vi.fn(),
    };
    const renderer = render(
      <SheetScopeContext value={scope}>
        <BottomActionBar testID="bar">
          <Text>Go</Text>
        </BottomActionBar>
      </SheetScopeContext>,
    );
    expect(bar(renderer).props.style).toEqual({ paddingBottom: 12 });
  });

  it("split（默认）：每个子项各占一格等分槽，假值子项不占格", () => {
    const renderer = render(
      <BottomActionBar testID="bar">
        <Text>Withdraw</Text>
        {false}
        <Text>Deposit</Text>
      </BottomActionBar>,
    );
    const cells = slots(renderer);
    expect(cells).toHaveLength(2);
    expect(cells.map(texts)).toEqual([["Withdraw"], ["Deposit"]]);
    for (const cell of cells) expect(String(cell.props.className)).toContain("flex-1");
    expect(String(bar(renderer).props.className)).toContain("flex-row");
  });

  it("stack：子项原样竖排，不包等分槽", () => {
    const renderer = render(
      <BottomActionBar testID="bar" variant="stack">
        <Text>Add another backup</Text>
        <Text>Continue</Text>
      </BottomActionBar>,
    );
    expect(slots(renderer).map((child) => child.type)).toEqual(["Text", "Text"]);
    expect(String(bar(renderer).props.className)).not.toContain("flex-row");
  });

  it("透传 onLayout（宿主要量栏高喂键盘避让）与布局 className", () => {
    const onLayout = vi.fn();
    const renderer = render(
      <BottomActionBar testID="bar" className="mt-2" onLayout={onLayout}>
        <Text>Go</Text>
      </BottomActionBar>,
    );
    expect(bar(renderer).props.onLayout).toBe(onLayout);
    expect(String(bar(renderer).props.className)).toContain("mt-2");
  });
});
