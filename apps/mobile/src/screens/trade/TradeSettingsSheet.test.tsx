// 设置面容器 ↔ 共享 store 的接线闸（SIGLA-527）——只证「取反接对了、两个方向都通、写回落到共享值」。
// 行的呈现契约（标签 / 可访问角色 / 不自持状态）由 TradeSettingsSheetView.test.tsx 钉住，这里不重复。
//
// 用真 store 而不是 mock：本票要证的恰恰是「store 存 skip、UI 呈现 confirm」这一层取反，
// 把 store 换成替身就等于把被测的东西替换掉了。
import { act, createElement, type ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import { TestAccountProvider } from "@sigla/account/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";
import {
  setHoldToCloseAll,
  setSkipMarketCloseConfirm,
  setSkipReverseConfirm,
  useSkipMarketCloseConfirm,
  useSkipReverseConfirm,
} from "@sigla/trade-settings";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// RN / NativeWind 原语在 node 环境 import 即炸，替身只保留本测试用得上的 props 契约
// （同 TradeSettingsSheetView.test.tsx 的替身，两处断言的是同一批 props）。
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../ui", () => ({
  Icon: "Ionicons",
  SheetScrollView: "ScrollView",
  SheetHeader: "SheetHeader",
  Input: (props: Record<string, unknown>) => createElement("Input", props),
  Toggle: (props: Record<string, unknown>) =>
    createElement("Toggle", {
      ...props,
      accessibilityRole: "switch",
      accessibilityState: { checked: props.on },
    }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));

// Spot Dusting（SIGLA-1023）是账户级服务端值，与本闸证的偏好取反无关：按未连接钱包装配（该段不渲染）。
// 真 `useSpotDusting` 跑在 fake spot runtime 上；它读的会话 / 写意图门 / signer 按未连接钱包给
// （`TestAccountProvider account={null}` ⇒ 无 master、无 signer；写意图门 NotReady 且不放行）。

/** 设置面里的 Spot Dusting 段读真 spot hook：包 fake runtime 与 React Query。 */
function withSpot(element: ReactElement): ReactElement {
  return createElement(
    QueryClientProvider,
    { client: new QueryClient() },
    createElement(
      RuntimeRegistryProvider,
      { create: () => [bindRuntime(spotRuntimeSlot, createTestSpotRuntime())] },
      createElement(
        TestAccountProvider,
        { account: null },
        createElement(
          TradingWriteIntentAdapterProvider,
          {
            gateKind: "NotReady",
            guard: () => false,
            requestEnableTrading: () => undefined,
            connect: () => undefined,
          },
          element,
        ),
      ),
    ),
  );
}

const { TradeSettingsSheet } = await import("./TradeSettingsSheet");

function getSwitch(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing switch: ${testID}`);
  return match;
}

/** 直接读共享 store 的当前值（非反应式），断言写回真的落到了偏好上而不只停在 UI。 */
function readSkips(): { marketClose: boolean; reverse: boolean } {
  const renderer = createRoot({ textComponentTypes: [] });
  let snapshot = { marketClose: false, reverse: false };
  function Probe() {
    snapshot = { marketClose: useSkipMarketCloseConfirm(), reverse: useSkipReverseConfirm() };
    return null;
  }
  act(() => renderer.render(<Probe />));
  act(() => renderer.unmount());
  return snapshot;
}

describe("TradeSettingsSheet 与共享确认偏好的接线", () => {
  beforeEach(() => {
    setSkipMarketCloseConfirm(false);
    setSkipReverseConfirm(false);
    setHoldToCloseAll(false);
  });

  it("Hold to close all positions 正向直连共享值，不取反（SIGLA-1027）", () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() => renderer.render(withSpot(<TradeSettingsSheet />)));

    const read = () =>
      getSwitch(renderer.container, "hold-to-close-all-toggle").props.accessibilityState;
    expect(read()).toEqual({ checked: false });
    act(() => {
      getSwitch(renderer.container, "hold-to-close-all-toggle").props.onChange(true);
    });
    expect(read()).toEqual({ checked: true });
    expect(readSkips()).toEqual({ marketClose: false, reverse: false });

    act(() => renderer.unmount());
  });

  it("store 存 skip、设置面按「确认开着吗」正向呈现：skip=false 播报开", () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() => renderer.render(withSpot(<TradeSettingsSheet />)));

    expect(
      getSwitch(renderer.container, "market-close-confirmation-toggle").props.accessibilityState,
    ).toEqual({ checked: true });
    expect(
      getSwitch(renderer.container, "reverse-confirmation-toggle").props.accessibilityState,
    ).toEqual({ checked: true });

    act(() => renderer.unmount());
  });

  it("关掉某一行 ⇒ 写回对应 skip=true；另一行不受影响", () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() => renderer.render(withSpot(<TradeSettingsSheet />)));

    act(() => {
      getSwitch(renderer.container, "market-close-confirmation-toggle").props.onChange(false);
    });
    expect(readSkips()).toEqual({ marketClose: true, reverse: false });
    // 反应式：写回后行自己就回弹到关。
    expect(
      getSwitch(renderer.container, "market-close-confirmation-toggle").props.accessibilityState,
    ).toEqual({ checked: false });

    act(() => {
      getSwitch(renderer.container, "reverse-confirmation-toggle").props.onChange(false);
    });
    expect(readSkips()).toEqual({ marketClose: true, reverse: true });

    act(() => renderer.unmount());
  });

  it("单向门闭合：sheet 里勾过「不再提示」之后，设置面仍能把确认打开", () => {
    // 模拟 ReverseSheet / 市价平仓 review 里勾了「不再提示」。
    setSkipMarketCloseConfirm(true);
    setSkipReverseConfirm(true);

    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() => renderer.render(withSpot(<TradeSettingsSheet />)));

    // 双向同步的另一半：sheet 那边写的值，设置面这边原样读出来（都是关）。
    expect(
      getSwitch(renderer.container, "market-close-confirmation-toggle").props.accessibilityState,
    ).toEqual({ checked: false });
    expect(
      getSwitch(renderer.container, "reverse-confirmation-toggle").props.accessibilityState,
    ).toEqual({ checked: false });

    act(() => {
      getSwitch(renderer.container, "market-close-confirmation-toggle").props.onChange(true);
    });
    act(() => {
      getSwitch(renderer.container, "reverse-confirmation-toggle").props.onChange(true);
    });
    expect(readSkips()).toEqual({ marketClose: false, reverse: false });

    act(() => renderer.unmount());
  });
});
