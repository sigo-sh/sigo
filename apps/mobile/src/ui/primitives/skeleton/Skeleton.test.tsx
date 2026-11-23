import { act } from "react";
import { Text } from "react-native";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Skeleton, SkeletonBlocks } from "./Skeleton";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ View: "View", Text: "Text" }));

// 可控的系统减弱动效开关。`vi.mock` hoisted，返回值必须接 `vi.hoisted` 才在工厂作用域内可用。
const { mockUseReducedMotion } = vi.hoisted(() => ({
  mockUseReducedMotion: vi.fn<() => boolean>(),
}));

vi.mock("react-native-reanimated", () => ({
  default: { View: "View" },
  css: { keyframes: (definitions: unknown) => ({ keyframes: definitions }) },
  cubicBezier: (...points: number[]) => ({ cubicBezier: points }),
  useReducedMotion: () => mockUseReducedMotion(),
}));

// 屏级展示轴（壳级失焦闸写入）：默认在展示，失焦用例里改 false。
const { mockDisplay } = vi.hoisted(() => ({ mockDisplay: { current: true } }));

vi.mock("../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: mockDisplay.current, data: mockDisplay.current }),
}));

function renderViews(node: React.ReactElement): TestInstance[] {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer.container.queryAll((element) => element.type === "View") as TestInstance[];
}

function renderSkeleton(node: React.ReactElement): TestInstance {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer.container.queryAll((element) => element.type === "View")[0] as TestInstance;
}

describe("Skeleton", () => {
  beforeEach(() => {
    mockUseReducedMotion.mockReturnValue(false);
    mockDisplay.current = true;
  });

  // 失焦 tab 常驻挂载、骨架一直挂着：不停脉冲就是几百条每帧提交在后台占主线程。
  it("本屏不在展示（失焦 / 被 sheet 盖满）时不脉冲", () => {
    mockDisplay.current = false;
    expect(renderSkeleton(<Skeleton className="h-4 w-32 rounded" />).props.style).toBeUndefined();
  });

  it("SkeletonBlocks 统一驱动脉冲，内层色块不再各起一条", () => {
    const [blocks, ...cells] = renderViews(
      <SkeletonBlocks>
        <Skeleton className="h-4 w-32 rounded" />
        <Skeleton className="h-4 w-16 rounded" />
      </SkeletonBlocks>,
    );

    expect(blocks?.props.style).toMatchObject({ animationIterationCount: "infinite" });
    expect(cells).toHaveLength(2);
    for (const cell of cells) expect(cell.props.style).toBeUndefined();
  });

  it("SkeletonBlocks 在本屏不展示时同样停脉冲", () => {
    mockDisplay.current = false;
    const [blocks] = renderViews(
      <SkeletonBlocks>
        <Skeleton className="h-4 w-32 rounded" />
      </SkeletonBlocks>,
    );

    expect(blocks?.props.style).toBeUndefined();
  });

  it("默认脉冲，色块走 surface token", () => {
    const view = renderSkeleton(<Skeleton className="h-4 w-32 rounded" />);

    expect(view.props.className).toBe("bg-fill-2 h-4 w-32 rounded");
    expect(view.props.style).toMatchObject({ animationIterationCount: "infinite" });
  });

  // SIGLA-892：NativeWind `animate-pulse` 经 css-interop 起的 `withRepeat(-1)` 卸载不停，
  // 在 UI runtime 上泄漏每帧回调。脉冲只准走 Reanimated 原生 CSS animation（`style.animationName`）。
  it("脉冲走 Reanimated CSS animation，className 不含 NativeWind 动画类", () => {
    const view = renderSkeleton(<Skeleton className="h-4 w-32 rounded" />);

    expect(String(view.props.className)).not.toMatch(/\banimate-|\btransition/);
    expect(view.props.style).toHaveProperty("animationName");
  });

  it("animated=false 时退化为静态色块（不脉冲）", () => {
    const view = renderSkeleton(<Skeleton className="h-4 w-32 rounded" animated={false} />);

    expect(view.props.className).toBe("bg-fill-2 h-4 w-32 rounded");
    expect(view.props.style).toBeUndefined();
  });

  it("颜色只出自主题 token，不落任何写死色值", () => {
    const className = String(renderSkeleton(<Skeleton className="h-4 rounded" />).props.className);

    expect(className).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });

  it("系统减弱动效开启时退化为静态色块", () => {
    mockUseReducedMotion.mockReturnValue(true);
    expect(renderSkeleton(<Skeleton className="h-4 w-32 rounded" />).props.style).toBeUndefined();
  });

  it("系统减弱动效开启但 animated=false 仍为静态色块", () => {
    mockUseReducedMotion.mockReturnValue(true);
    expect(
      renderSkeleton(<Skeleton className="h-4 w-32 rounded" animated={false} />).props.style,
    ).toBeUndefined();
  });

  it("系统减弱动效关闭时照常脉冲", () => {
    mockUseReducedMotion.mockReturnValue(false);
    expect(renderSkeleton(<Skeleton className="h-4 rounded" />).props.style).toHaveProperty(
      "animationName",
    );
  });

  it("matchText 生成同 className 的透明文字当量高尺子", () => {
    const view = renderSkeleton(
      <Skeleton className="w-40 rounded-lg" matchText="text-display-lg font-mono-bold" />,
    );
    const text = view.queryAll((element) => element.type === "Text")[0] as TestInstance;

    expect(text.props.className).toBe("text-display-lg font-mono-bold text-transparent");
  });

  it("没传 matchText 也没传 children 时不渲染任何子节点", () => {
    const view = renderSkeleton(<Skeleton className="w-40 rounded-lg" />);

    expect(view.queryAll((element) => element.type === "Text")).toHaveLength(0);
  });

  it("children 优先于 matchText（手写尺子的口子）", () => {
    const view = renderSkeleton(
      <Skeleton className="w-40 rounded-lg" matchText="text-display-lg">
        <Text className="custom-ruler">—</Text>
      </Skeleton>,
    );
    const text = view.queryAll((element) => element.type === "Text")[0] as TestInstance;

    expect(text.props.className).toBe("custom-ruler");
  });
});
