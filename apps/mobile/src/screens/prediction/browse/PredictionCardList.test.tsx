// 浏览面三态的分派 + 失败态那条出路（SIGLA-544）。判据：
//   ① 加载 / 失败 / 空 / 有卡 四态**互斥**且各自渲对（三态混渲是本仓 prediction 面在 web 上栽过的坑）；
//   ② 失败态必须给 Retry，且**真的**把 `refetch` 打出去——这条断言存在的理由是：读 hook 的自动重取
//      是 60s 一轮、切走切回也不重取，按钮不通电就等于一分钟死屏（模拟器上实测撞到过）。
import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PredictionCardView } from "@sigla/prediction";

import { PredictionCardList } from "./PredictionCardList";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
// Skeleton 读系统减弱动效（SIGLA-695），真 reanimated 在 jsdom 下 import 即炸 → 走替身 kit。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
// 本仓不用 flash-list 的官方 mock（它只给 jest 专用 jestSetup.js），假件自己写。
vi.mock("../../../ui", async () => ({
  ...(await vi.importActual("../../../ui/foundation/fixedColors")),
  ...(await vi.importActual("../../../ui/patterns/state-panel/StatePanel")),
  SkeletonList: (await import("../../../ui/testing")).SkeletonListFake,
  ...(await vi.importActual("../../../ui/primitives/card/Card")),
  ...(await vi.importActual("../../../ui/primitives/skeleton/Skeleton")),
  ...(await vi.importActual("../../../ui/foundation/radius")),
  ...(await vi.importActual("../../../ui/primitives/skeleton/skeletonSlotKeys")),
  FlashList: "FlashList",
}));
// macro 由 vitest 配置展开成 @lingui/react 运行时调用，故替身挂在运行时那一层（同既有壳测试）。
vi.mock("@lingui/react", () => ({
  Trans: ({ children, message }: { children?: ReactNode; message?: string }) =>
    message ?? children ?? null,
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));
// ProbGauge / 图表走 react-native-svg，vitest 下 import 即语法错（未走 RN 转译链）。
vi.mock("react-native-svg", () => ({
  default: "Svg",
  Circle: "Circle",
  Defs: "Defs",
  LinearGradient: "LinearGradient",
  Line: "Line",
  Path: "Path",
  Polyline: "Polyline",
  Stop: "Stop",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#0f0", mutedForeground: "#666", text3: "#888" }),
}));

const onRetry = vi.fn();

function query(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === testID)[0];
}

async function render(props: {
  isLoading?: boolean;
  isError?: boolean;
  cards?: PredictionCardView[];
}) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(
      <PredictionCardList
        cards={props.cards ?? []}
        isLoading={props.isLoading ?? false}
        isError={props.isError ?? false}
        onRetry={onRetry}
        locale="en-US"
      />,
    ),
  );
  return renderer;
}

beforeEach(() => vi.clearAllMocks());

describe("Prediction 浏览面三态", () => {
  it("加载中只出转圈——不出失败文案、不出空态", async () => {
    const renderer = await render({ isLoading: true });

    expect(query(renderer.container, "prediction-loading")).toBeDefined();
    expect(query(renderer.container, "prediction-error")).toBeUndefined();
    expect(query(renderer.container, "prediction-card-list")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("失败态盖过列表，且带 Retry", async () => {
    const renderer = await render({ isError: true });

    expect(query(renderer.container, "prediction-error")).toBeDefined();
    expect(query(renderer.container, "prediction-card-list")).toBeUndefined();
    expect(query(renderer.container, "prediction-error-retry")).toBeDefined();
    await act(async () => renderer.unmount());
  });

  it("Retry 真的把重取打出去（按钮不通电 = 一分钟死屏）", async () => {
    const renderer = await render({ isError: true });

    await act(async () => query(renderer.container, "prediction-error-retry")?.props.onPress());

    expect(onRetry).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it("加载完成且无失败 → 渲列表（空卡由列表自己的空态兜）", async () => {
    const renderer = await render({});

    expect(query(renderer.container, "prediction-card-list")).toBeDefined();
    expect(query(renderer.container, "prediction-loading")).toBeUndefined();
    expect(query(renderer.container, "prediction-error")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("🔴 加载态优先于失败态：重取期间不该把上一轮的失败文案继续糊在屏上", async () => {
    const renderer = await render({ isLoading: true, isError: true });

    expect(query(renderer.container, "prediction-loading")).toBeDefined();
    expect(query(renderer.container, "prediction-error")).toBeUndefined();
    await act(async () => renderer.unmount());
  });
});
