import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PercentSlider } from "./PercentSlider";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type GestureCallback = (event: { x: number }, success?: boolean) => void;

const gestureMocks = vi.hoisted(() => ({
  begin: undefined as GestureCallback | undefined,
  update: undefined as GestureCallback | undefined,
  end: undefined as GestureCallback | undefined,
  finalize: undefined as GestureCallback | undefined,
  tapEnd: undefined as GestureCallback | undefined,
}));

const workletMocks = vi.hoisted(() => ({
  deferUi: false,
  jsQueue: [] as Array<() => void>,
  uiQueue: [] as Array<() => void>,
}));

// iOS 原生分支见 PercentSliderIos.test.tsx；本文件守 Android 的 JS 件。
vi.mock("react-native", () => ({ Platform: { OS: "android" }, View: "View" }));
vi.mock("@expo/ui/swift-ui", () => ({ Host: "Host", Slider: "SwiftSlider" }));
vi.mock("@expo/ui/swift-ui/modifiers", () => ({ tint: (color: string) => ({ tint: color }) }));
vi.mock("../../../platform/theme/themeState", () => ({ useResolvedTheme: () => "dark" }));

vi.mock("react-native-gesture-handler", async () => {
  const pan = {
    onBegin(callback: GestureCallback) {
      gestureMocks.begin = callback;
      return pan;
    },
    onUpdate(callback: GestureCallback) {
      gestureMocks.update = callback;
      return pan;
    },
    onEnd(callback: GestureCallback) {
      gestureMocks.end = callback;
      return pan;
    },
    onFinalize(callback: GestureCallback) {
      gestureMocks.finalize = callback;
      return pan;
    },
  };
  const tap = {
    onEnd(callback: GestureCallback) {
      gestureMocks.tapEnd = callback;
      return tap;
    },
  };
  return {
    // Race 只做组合、不改各自回调，替身直接透传（组合语义归 RNGH 自己，本文件不重造）。
    Gesture: { Pan: () => pan, Tap: () => tap, Race: (...parts: unknown[]) => parts },
    GestureDetector: ({ children }: { readonly children: ReactNode }) => children,
  };
});

// 拖拽断言要读 shared value 被写进去的值 ⇒ `writable` 档；`runOnJS` 的落点接本文件的 jsQueue，
// 用例才控得住「worklet 回到 JS 线程」这一跳的时机。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock({
    sharedValue: "writable",
    scheduleOnJs: (run) => workletMocks.jsQueue.push(run),
  }),
);

vi.mock("react-native-worklets", () => ({
  scheduleOnUI: (worklet: (...args: unknown[]) => void, ...args: unknown[]) => {
    if (workletMocks.deferUi) workletMocks.uiQueue.push(() => worklet(...args));
    else worklet(...args);
  },
}));

// 触觉门面替身——本文件要数的是「调了几次」，门面自身的分流/闸门归 platform/haptics 那份单测。
const hapticMocks = vi.hoisted(() => ({ hapticSelection: vi.fn() }));

vi.mock("../../../platform/haptics/haptics", () => hapticMocks);

vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    border: "border",
    fill2: "fill2",
    fill: "fill",
    foreground: "foreground",
    text3: "text3",
  }),
}));

function findByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

function animatedStyle(element: TestInstance): Record<string, unknown> {
  const styles = element.props.style as Array<{ read?: () => object }>;
  const animated = styles.find((style) => typeof style?.read === "function");
  expect(animated).toBeDefined();
  return animated?.read?.() as Record<string, unknown>;
}

async function renderSlider(
  value: number,
  onChange: (value: number) => void,
  interactionIdentity: string,
): Promise<ReturnType<typeof createRoot>> {
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <PercentSlider value={value} onChange={onChange} interactionIdentity={interactionIdentity} />,
    ),
  );
  await act(async () =>
    findByTestId(renderer.container, "percent-slider-track").props.onLayout({
      nativeEvent: { layout: { width: 200 } },
    }),
  );
  return renderer;
}

function flushJsQueue(): void {
  const callbacks = workletMocks.jsQueue.splice(0);
  callbacks.forEach((callback) => callback());
}

beforeEach(() => {
  gestureMocks.begin = undefined;
  gestureMocks.update = undefined;
  gestureMocks.end = undefined;
  gestureMocks.finalize = undefined;
  gestureMocks.tapEnd = undefined;
  workletMocks.deferUi = false;
  workletMocks.jsQueue = [];
  workletMocks.uiQueue = [];
  hapticMocks.hapticSelection.mockClear();
});

describe("PercentSlider · Android JS 回退", () => {
  it("首次挂载的 UI 同步仍在排队时也接受当前手势的最终提交", async () => {
    workletMocks.deferUi = true;
    const onChange = vi.fn();
    const renderer = await renderSlider(0, onChange, "account-a:BTC");

    gestureMocks.begin?.({ x: 20 });
    gestureMocks.end?.({ x: 200 }, true);
    flushJsQueue();

    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange).toHaveBeenCalledWith(100);
    await act(async () => renderer.unmount());
  });

  it("拖动期每变一个百分点就实时提交一次，松手不再重复提交同一个值", async () => {
    const onChange = vi.fn();
    const renderer = await renderSlider(10, onChange, "account-a:BTC");

    gestureMocks.begin?.({ x: 20 });
    gestureMocks.update?.({ x: 170 });
    gestureMocks.update?.({ x: 60 });

    expect(animatedStyle(findByTestId(renderer.container, "percent-slider-fill"))).toEqual({
      width: "30%",
    });
    // 视觉不等 JS 这一跳：轨道已在 UI 线程走到 30%，提交还排在 JS 队列里。
    expect(onChange).not.toHaveBeenCalled();

    flushJsQueue();
    // 数量框与按钮副标要跟着手指走（SIGLA-805），故两帧各提交一次，而不是攒到松手；
    // 拖拽不吸附（去自动吸附改haptic），30% 是连续值原样提交，不再被拉去 25。
    expect(onChange.mock.calls.map((call) => call[0])).toEqual([85, 30]);

    onChange.mockClear();
    gestureMocks.end?.({ x: 60 }, true);
    gestureMocks.finalize?.({ x: 60 }, true);
    flushJsQueue();

    // 松手值与最后一次实时提交相同 ⇒ 不再白跑一次重算。
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("同一个百分点上连续多帧只提交一次", async () => {
    const onChange = vi.fn();
    const renderer = await renderSlider(0, onChange, "account-a:BTC");

    gestureMocks.begin?.({ x: 0 });
    // x ∈ [84, 84.8] ⇒ 取整后同为 42%，三帧同值（x=85 会进位到 43，不能混进来）。
    for (const x of [84, 84.4, 84.8]) gestureMocks.update?.({ x });
    flushJsQueue();

    expect(onChange).toHaveBeenCalledExactlyOnceWith(42);
    await act(async () => renderer.unmount());
  });

  // 🔴 实时提交的回流守卫（SIGLA-805）：每次提交都会让受控值变成新代际，若把它误当「外部编辑」，
  // `commitPercent` 的旧代际丢弃守卫会掐掉本次手势剩下的每一帧 —— 症状是「拖动只动一下就不跟手」。
  it("自己提交后受控值回流，本次手势后续的帧仍继续提交", async () => {
    const onChange = vi.fn();
    const identity = "account-a:BTC";
    const renderer = await renderSlider(0, onChange, identity);

    gestureMocks.begin?.({ x: 0 });
    gestureMocks.update?.({ x: 84 });
    flushJsQueue();
    expect(onChange).toHaveBeenCalledWith(42);

    // 受控值跟着我们刚提交的值回流（真实场景里由 order ticket 重算后喂回来）。
    await act(async () =>
      renderer.render(
        <PercentSlider value={42} onChange={onChange} interactionIdentity={identity} />,
      ),
    );

    gestureMocks.update?.({ x: 120 });
    flushJsQueue();

    expect(onChange).toHaveBeenLastCalledWith(60);
    await act(async () => renderer.unmount());
  });

  // 🔴 SIGLA-1164：现货派生值经 lot 截断 / 取整后回不到提交的整数（提交 42 回流 41）。认领不能靠值相等，
  // 否则旧代际守卫吞掉本次手势其后的全部提交。
  it("回流值不等于提交值时，本次手势后续的帧仍全部送达", async () => {
    const onChange = vi.fn();
    const identity = "account-a:HYPE";
    const renderer = await renderSlider(0, onChange, identity);

    gestureMocks.begin?.({ x: 0 });
    gestureMocks.update?.({ x: 84 });
    flushJsQueue();
    await act(async () =>
      renderer.render(
        <PercentSlider value={41} onChange={onChange} interactionIdentity={identity} />,
      ),
    );
    gestureMocks.update?.({ x: 120 });
    flushJsQueue();
    await act(async () =>
      renderer.render(
        <PercentSlider value={59} onChange={onChange} interactionIdentity={identity} />,
      ),
    );
    gestureMocks.update?.({ x: 160 });
    flushJsQueue();

    expect(onChange.mock.calls.map((call) => call[0])).toEqual([42, 60, 80]);
    await act(async () => renderer.unmount());
  });

  it("松手后视觉对齐受控值，而不是停在手指位置", async () => {
    const onChange = vi.fn();
    const identity = "account-a:HYPE";
    const renderer = await renderSlider(5, onChange, identity);

    gestureMocks.begin?.({ x: 0 });
    gestureMocks.update?.({ x: 84 });
    flushJsQueue();
    // 回流值与手指位置不同，且与松手前的受控值相同 ⇒ `value` 不变，仅靠值同步不会拉回视觉。
    await act(async () =>
      renderer.render(
        <PercentSlider value={5} onChange={onChange} interactionIdentity={identity} />,
      ),
    );
    gestureMocks.end?.({ x: 84 }, true);
    await act(async () => flushJsQueue());

    expect(animatedStyle(findByTestId(renderer.container, "percent-slider-fill"))).toEqual({
      width: "5%",
    });
    await act(async () => renderer.unmount());
  });

  it("拖拽全程不吸附，档位邻域内也保留连续值", async () => {
    const onChange = vi.fn();
    const renderer = await renderSlider(0, onChange, "account-a:BTC");

    gestureMocks.begin?.({ x: 20 });
    gestureMocks.update?.({ x: 84 });

    expect(animatedStyle(findByTestId(renderer.container, "percent-slider-fill"))).toEqual({
      width: "42%",
    });
    expect(onChange).not.toHaveBeenCalled();

    // x=104 ⇒ 52%，落在 50 档的 ±6 触觉带内——旧行为会被拉去 50，现在保留连续值 52。
    gestureMocks.update?.({ x: 104 });
    gestureMocks.end?.({ x: 104 }, true);
    flushJsQueue();
    expect(onChange).toHaveBeenLastCalledWith(52);
    await act(async () => renderer.unmount());
  });

  it("取消手势时恢复拖动期间收到的最新外部值，不提交半成品", async () => {
    const onChange = vi.fn();
    const identity = "account-a:BTC";
    const renderer = await renderSlider(10, onChange, identity);

    gestureMocks.begin?.({ x: 20 });
    gestureMocks.update?.({ x: 160 });
    const finalizeGesture = gestureMocks.finalize;
    await act(async () =>
      renderer.render(
        <PercentSlider value={40} onChange={onChange} interactionIdentity={identity} />,
      ),
    );
    // x=160 ⇒ 80%，拖拽不吸附，视觉停在连续值 80（旧行为会被拉去 75）。
    expect(animatedStyle(findByTestId(renderer.container, "percent-slider-fill"))).toEqual({
      width: "80%",
    });

    finalizeGesture?.({ x: 160 }, false);

    expect(animatedStyle(findByTestId(renderer.container, "percent-slider-fill"))).toEqual({
      width: "40%",
    });
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("输入框等外部编辑在空闲时同步视觉值，下一次拖动仍提交最终值", async () => {
    const firstOnChange = vi.fn();
    const latestOnChange = vi.fn();
    const identity = "account-a:BTC";
    const renderer = await renderSlider(10, firstOnChange, identity);

    await act(async () =>
      renderer.render(
        <PercentSlider value={65} onChange={latestOnChange} interactionIdentity={identity} />,
      ),
    );
    expect(animatedStyle(findByTestId(renderer.container, "percent-slider-fill"))).toEqual({
      width: "65%",
    });

    gestureMocks.begin?.({ x: 130 });
    gestureMocks.end?.({ x: 200 }, true);
    flushJsQueue();

    expect(firstOnChange).not.toHaveBeenCalled();
    expect(latestOnChange).toHaveBeenCalledOnce();
    expect(latestOnChange).toHaveBeenCalledWith(100);
    await act(async () => renderer.unmount());
  });

  it("成功结束后 JS 回调迟到时不覆盖更晚的同市场外部编辑", async () => {
    const onChange = vi.fn();
    const identity = "account-a:BTC";
    const renderer = await renderSlider(10, onChange, identity);

    gestureMocks.begin?.({ x: 20 });
    gestureMocks.end?.({ x: 190 }, true);
    await act(async () =>
      renderer.render(
        <PercentSlider value={65} onChange={onChange} interactionIdentity={identity} />,
      ),
    );
    flushJsQueue();

    expect(onChange).not.toHaveBeenCalled();
    expect(animatedStyle(findByTestId(renderer.container, "percent-slider-fill"))).toEqual({
      width: "65%",
    });
    await act(async () => renderer.unmount());
  });

  it("同市场外部值发生 ABA 变化后也不放行旧手势回调", async () => {
    const onChange = vi.fn();
    const identity = "account-a:BTC";
    const renderer = await renderSlider(10, onChange, identity);

    gestureMocks.begin?.({ x: 20 });
    gestureMocks.end?.({ x: 190 }, true);
    await act(async () =>
      renderer.render(
        <PercentSlider value={65} onChange={onChange} interactionIdentity={identity} />,
      ),
    );
    await act(async () =>
      renderer.render(
        <PercentSlider value={10} onChange={onChange} interactionIdentity={identity} />,
      ),
    );
    flushJsQueue();

    expect(onChange).not.toHaveBeenCalled();
    expect(animatedStyle(findByTestId(renderer.container, "percent-slider-fill"))).toEqual({
      width: "10%",
    });
    await act(async () => renderer.unmount());
  });

  it("公开编辑明确拒绝或 no-op 时恢复受控视觉值", async () => {
    const onChange = vi.fn(() => false);
    const renderer = await renderSlider(10, onChange, "account-a:BTC");

    gestureMocks.begin?.({ x: 20 });
    // x=190 ⇒ 95%，拖拽不吸附，提交的是连续值（旧行为会被拉去 100）。
    gestureMocks.end?.({ x: 190 }, true);
    flushJsQueue();

    expect(onChange).toHaveBeenCalledWith(95);
    expect(animatedStyle(findByTestId(renderer.container, "percent-slider-fill"))).toEqual({
      width: "10%",
    });
    await act(async () => renderer.unmount());
  });

  it("市场或账户运行时切换后丢弃旧手势迟到提交", async () => {
    const oldOnChange = vi.fn();
    const nextOnChange = vi.fn();
    const oldIdentity = "account-a:BTC";
    const renderer = await renderSlider(10, oldOnChange, oldIdentity);

    gestureMocks.begin?.({ x: 20 });
    const oldUpdate = gestureMocks.update;
    const oldEnd = gestureMocks.end;
    const oldFinalize = gestureMocks.finalize;

    await act(async () =>
      renderer.render(
        <PercentSlider value={0} onChange={nextOnChange} interactionIdentity="account-a:ETH" />,
      ),
    );
    oldUpdate?.({ x: 180 });
    oldEnd?.({ x: 150 }, true);
    oldFinalize?.({ x: 150 }, true);
    flushJsQueue();

    expect(oldOnChange).not.toHaveBeenCalled();
    expect(nextOnChange).not.toHaveBeenCalled();
    expect(animatedStyle(findByTestId(renderer.container, "percent-slider-fill"))).toEqual({
      width: "0%",
    });
    await act(async () => renderer.unmount());
  });

  it("市场切换后的 UI 同步仍在排队时也接纳新身份手势", async () => {
    const oldOnChange = vi.fn();
    const nextOnChange = vi.fn();
    const renderer = await renderSlider(10, oldOnChange, "account-a:BTC");
    workletMocks.deferUi = true;

    await act(async () =>
      renderer.render(
        <PercentSlider value={0} onChange={nextOnChange} interactionIdentity="account-a:ETH" />,
      ),
    );
    await act(async () =>
      findByTestId(renderer.container, "percent-slider-track").props.onLayout({
        nativeEvent: { layout: { width: 200 } },
      }),
    );
    gestureMocks.begin?.({ x: 20 });
    gestureMocks.end?.({ x: 200 }, true);
    flushJsQueue();

    expect(oldOnChange).not.toHaveBeenCalled();
    expect(nextOnChange).toHaveBeenCalledWith(100);
    await act(async () => renderer.unmount());
  });

  it("卸载后丢弃已经排进 JS 队列的最终提交", async () => {
    const onChange = vi.fn();
    const renderer = await renderSlider(10, onChange, "account-a:BTC");

    gestureMocks.begin?.({ x: 20 });
    gestureMocks.end?.({ x: 100 }, true);
    await act(async () => renderer.unmount());
    flushJsQueue();

    expect(onChange).not.toHaveBeenCalled();
  });
});

/**
 * 🔴 SIGLA-641 AC：跨档触觉挂在 UI 线程 worklet 的 `onUpdate` 上，每帧都跑。没有 `lastNotch` 去重
 * 就是「每帧一震」。下面数的是**真实交互路径**（真 `usePercentSliderInteraction` + 真手势回调），
 * 不是纯函数重放。
 */
describe("PercentSlider 跨档触觉", () => {
  it("0 → 100 拖一次：201 帧只震 4 次（起点 0 是基线，之后跨 25/50/75/100）", async () => {
    const renderer = await renderSlider(0, vi.fn(), "account-a:BTC");

    // 轨道 200px，每 px 一帧 = 201 帧，比真实 60fps 手势的采样还密。
    gestureMocks.begin?.({ x: 0 });
    for (let x = 1; x <= 200; x += 1) gestureMocks.update?.({ x });
    flushJsQueue();

    expect(hapticMocks.hapticSelection).toHaveBeenCalledTimes(4);
    await act(async () => renderer.unmount());
  });

  it("在同一档的吸附区里来回蹭：一次都不震", async () => {
    const renderer = await renderSlider(50, vi.fn(), "account-a:BTC");

    // x ∈ [96,104] ⇒ percent ∈ [48,52]，全在 50 档的吸附区内。
    gestureMocks.begin?.({ x: 100 });
    for (const x of [98, 102, 96, 104, 100]) gestureMocks.update?.({ x });
    flushJsQueue();

    expect(hapticMocks.hapticSelection).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  // 稿删了文字档位行（SIGLA-805），精确跳档改由 tap 承担：同一条 `selectPercent`，触觉去重口径不变。
  it("点轨道上已选中的那一档不震，点别的档才震", async () => {
    const renderer = await renderSlider(25, vi.fn(), "account-a:BTC");

    // 轨道 200px：x=50 ⇒ 25%（当前值），x=150 ⇒ 75%。
    gestureMocks.tapEnd?.({ x: 50 }, true);
    flushJsQueue();
    expect(hapticMocks.hapticSelection).not.toHaveBeenCalled();

    gestureMocks.tapEnd?.({ x: 150 }, true);
    flushJsQueue();
    expect(hapticMocks.hapticSelection).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });
});

// 删标签行前，纯 tap 走的是 pan 的 `onFinalize` 回滚路径，一次都提交不出去（SIGLA-805）。
describe("PercentSlider 点轨道跳档", () => {
  it("点轨道提交该位置的百分比，吸附区内跳到整档", async () => {
    const onChange = vi.fn();
    const renderer = await renderSlider(0, onChange, "account-a:BTC");

    // x=104 ⇒ 52%，落在 50 档的 ±6 吸附区内。
    gestureMocks.tapEnd?.({ x: 104 }, true);
    flushJsQueue();

    expect(onChange).toHaveBeenCalledWith(50);
    await act(async () => renderer.unmount());
  });

  it("吸附区外的点按保留连续值，不硬拉到整档", async () => {
    const onChange = vi.fn();
    const renderer = await renderSlider(0, onChange, "account-a:BTC");

    // x=80 ⇒ 40%，距最近档（25 / 50）都超过阈值 6。
    gestureMocks.tapEnd?.({ x: 80 }, true);
    flushJsQueue();

    expect(onChange).toHaveBeenCalledWith(40);
    await act(async () => renderer.unmount());
  });

  it("未成功识别的点按不提交", async () => {
    const onChange = vi.fn();
    const renderer = await renderSlider(0, onChange, "account-a:BTC");

    gestureMocks.tapEnd?.({ x: 104 }, false);
    flushJsQueue();

    expect(onChange).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });
});
