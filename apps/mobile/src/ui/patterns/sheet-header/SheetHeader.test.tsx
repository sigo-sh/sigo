// SheetHeader 统一导航栏形态：标题居中、左右各一个按钮位；iOS 26+ 玻璃圆，其余实底圆。
// 在原生 sheet 内发布到 header 槽、本位留占位；不在 sheet 内就地渲染（下面多数用例走这条）。
import { act, createElement, type ReactElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SheetScopeContext } from "../../infra/sheet/sheetScope";
import { SheetHeader } from "./SheetHeader";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const platform = vi.hoisted(() => ({ OS: "android", Version: 34 as string | number }));
vi.mock("react-native", () => ({
  Platform: platform,
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("../../primitives/glass-icon-button/GlassIconButton", () => ({
  GlassIconButton: "GlassIconButton",
}));
vi.mock("../../primitives/icon/Icon", () => ({ Icon: "Icon" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    foreground: "fg",
    primaryForeground: "primary-fg",
    disabledText: "disabled",
  }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (descriptor: string | { id?: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id ?? ""),
  }),
}));
vi.mock("../back-button/BackButton", () => ({ BackButton: "BackButton" }));

function render(node: ReactElement): TestInstance {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer.container;
}

function byTestID(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === testID)[0];
}

function sideSlots(container: TestInstance): TestInstance[] {
  return container.queryAll(
    (element) => element.type === "View" && element.props.className?.includes?.("min-w-[44px]"),
  );
}

describe("SheetHeader · iOS < 26 / Android（实底圆）", () => {
  beforeEach(() => {
    platform.OS = "android";
    platform.Version = 34;
  });

  it("标题居中单行；两侧各一个 flex-1 按钮位", () => {
    const container = render(<SheetHeader title="Order type" titleTestID="title" />);
    const title = byTestID(container, "title");
    expect(title?.props.className).toContain("text-center");
    expect(title?.props.className).toContain("font-semibold");
    expect(title?.props.numberOfLines).toBe(1);
    const slots = sideSlots(container);
    expect(slots).toHaveLength(2);
    for (const slot of slots) expect(slot.props.className).toContain("flex-1");
  });

  it("在 sheet 内：顶栏发布到原生 header 槽，本位只留 64 高占位", () => {
    let published: ReactNode = null;
    const scope = {
      id: "sheet",
      cancel: vi.fn(),
      claimScrollable: () => () => undefined,
      publishHeader: (node: ReactNode) => {
        published = node;
        return () => undefined;
      },
    };
    const container = render(
      <SheetScopeContext value={scope}>
        <SheetHeader title="Order type" titleTestID="title" />
      </SheetScopeContext>,
    );
    expect(byTestID(container, "title")).toBeUndefined();
    expect(container.queryAll((e) => e.type === "View")[0]?.props.style).toEqual({ height: 64 });
    const slot = render(<SheetScopeContext value={scope}>{published}</SheetScopeContext>);
    expect(byTestID(slot, "title")).toBeDefined();
  });

  it("默认左位 ✕：读屏 Close，按下取消所在的原生 sheet", () => {
    let published: ReactNode = null;
    const cancel = vi.fn();
    const scope = {
      id: "sheet",
      cancel,
      claimScrollable: () => () => undefined,
      publishHeader: (node: ReactNode) => {
        published = node;
        return () => undefined;
      },
    };
    render(
      <SheetScopeContext value={scope}>
        <SheetHeader title="Close position" />
      </SheetScopeContext>,
    );
    const container = render(<SheetScopeContext value={scope}>{published}</SheetScopeContext>);
    const close = byTestID(container, "sheet-header-close");
    expect(close?.props.accessibilityLabel).toBe("Close");
    expect(close?.props.className).toContain("bg-fill");
    expect(sideSlots(container)[0]?.queryAll((e) => e === close)).toHaveLength(1);
    expect(sideSlots(container)[1]?.queryAll((e) => e === close)).toHaveLength(0);
    act(() => (close?.props.onPress as () => void)());
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("close={false} 不画 ✕", () => {
    const container = render(<SheetHeader title="Sign request" close={false} />);
    expect(byTestID(container, "sheet-header-close")).toBeUndefined();
  });

  it("right 占右位，关闭仍在左", () => {
    const container = render(
      <SheetHeader title="Number formatting" right={createElement("View", { testID: "right" })} />,
    );
    const close = byTestID(container, "sheet-header-close");
    expect(byTestID(container, "right")).toBeDefined();
    expect(sideSlots(container)[0]?.queryAll((e) => e === close)).toHaveLength(1);
    expect(sideSlots(container)[1]?.queryAll((e) => e.props.testID === "right")).toHaveLength(1);
  });

  // SIGLA-2082：币种详情 sheet 的顶栏 = 币种块居中 + 左侧关闭 + 右侧收藏星。
  it("titleView 替掉文字标题；rightIcon 占右位，关闭仍在左", () => {
    const onPress = vi.fn();
    const container = render(
      <SheetHeader
        title="BTC-USDC"
        titleTestID="title"
        titleView={createElement("View", { testID: "coin-block" })}
        rightIcon={{ icon: "star-outline", label: "Add to favorites", onPress, testID: "star" }}
      />,
    );
    expect(byTestID(container, "coin-block")).toBeDefined();
    expect(container.queryAll((element) => element.type === "Text")).toHaveLength(0);
    const close = byTestID(container, "sheet-header-close");
    expect(sideSlots(container)[0]?.queryAll((e) => e === close)).toHaveLength(1);
    const star = byTestID(container, "star");
    expect(star?.props.accessibilityLabel).toBe("Add to favorites");
    expect(sideSlots(container)[1]?.queryAll((e) => e === star)).toHaveLength(1);
    act(() => (star?.props.onPress as () => void)());
    expect(onPress).toHaveBeenCalledOnce();
  });

  it("onBack 占左位，不再画关闭", () => {
    const onBack = vi.fn();
    const container = render(<SheetHeader title="Continue with email" onBack={onBack} />);
    const back = container.queryAll((element) => element.type === "BackButton")[0];
    expect(back?.props.onPress).toBe(onBack);
    expect(sideSlots(container)[0]?.queryAll((e) => e === back)).toHaveLength(1);
    expect(byTestID(container, "sheet-header-close")).toBeUndefined();
  });

  it("表单：左取消 ✕ / 右确认 ✓（主操作填充），label 作读屏名，不画关闭 ✕", () => {
    const onCancel = vi.fn();
    const onDone = vi.fn();
    const container = render(
      <SheetHeader
        title="Edit routine"
        cancel={{ label: "Cancel", onPress: onCancel, testID: "cancel" }}
        done={{ label: "Done", onPress: onDone, testID: "done" }}
      />,
    );
    const cancelButton = byTestID(container, "cancel");
    const doneButton = byTestID(container, "done");
    expect(cancelButton?.props.accessibilityLabel).toBe("Cancel");
    expect(doneButton?.props.accessibilityLabel).toBe("Done");
    expect(doneButton?.props.className).toContain("bg-primary");
    expect(byTestID(container, "sheet-header-close")).toBeUndefined();
    act(() => (cancelButton?.props.onPress as () => void)());
    act(() => (doneButton?.props.onPress as () => void)());
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onDone).toHaveBeenCalledOnce();
  });

  it("doneDisabled：确认不可点、去掉主操作填充、读屏报 disabled", () => {
    const container = render(
      <SheetHeader
        title="New routine"
        done={{ label: "Add", onPress: vi.fn(), testID: "done" }}
        doneDisabled
      />,
    );
    const done = byTestID(container, "done");
    expect(done?.props.disabled).toBe(true);
    expect(done?.props.accessibilityState).toEqual({ disabled: true });
    expect(done?.props.className).not.toContain("bg-primary");
    expect(done?.queryAll((e) => e.type === "Icon")[0]?.props.color).toBe("disabled");
    const close = byTestID(container, "sheet-header-close");
    expect(sideSlots(container)[0]?.queryAll((e) => e === close)).toHaveLength(1);
    expect(sideSlots(container)[1]?.queryAll((e) => e === done)).toHaveLength(1);
  });
});

describe("SheetHeader · iOS 26+（系统玻璃圆）", () => {
  beforeEach(() => {
    platform.OS = "ios";
    platform.Version = "26.0";
  });

  it("取消 = xmark 玻璃、确认 = checkmark prominent，disabled 透传", () => {
    const onCancel = vi.fn();
    const onDone = vi.fn();
    const container = render(
      <SheetHeader
        title="Edit routine"
        cancel={{ label: "Cancel", onPress: onCancel, testID: "cancel" }}
        done={{ label: "Done", onPress: onDone, testID: "done" }}
        doneDisabled
      />,
    );
    expect(byTestID(container, "cancel")?.props).toMatchObject({
      symbol: "xmark",
      variant: "glass",
      accessibilityLabel: "Cancel",
      onPress: onCancel,
    });
    expect(byTestID(container, "done")?.props).toMatchObject({
      symbol: "checkmark",
      variant: "prominent",
      accessibilityLabel: "Done",
      onPress: onDone,
      disabled: true,
    });
    expect(container.queryAll((element) => element.type === "Pressable")).toHaveLength(0);
  });

  it("关闭 ✕ 同样是玻璃圆，与表单取消同一种按钮", () => {
    const container = render(<SheetHeader title="Markets" />);
    expect(byTestID(container, "sheet-header-close")).toMatchObject({
      type: "GlassIconButton",
      props: expect.objectContaining({ symbol: "xmark", variant: "glass" }) as unknown,
    });
  });
});
