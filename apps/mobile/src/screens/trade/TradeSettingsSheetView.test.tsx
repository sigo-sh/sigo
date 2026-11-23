import { act, createElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradeSettingsSheetView, type SpotDustingSetting } from "./TradeSettingsSheetView";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
// Input 本体在 node 测试环境里只用得上它的 props 契约；替身把 props 原样挂在元素上，编辑态逻辑仍跑真实实现。
vi.mock("../../ui", () => ({
  Icon: "Ionicons",
  SheetScrollView: "ScrollView",
  SheetHeader: ({ title, titleTestID }: { title: ReactNode; titleTestID?: string }) =>
    createElement("Text", { accessibilityRole: "header", testID: titleTestID }, title),
  Input: (props: Record<string, unknown>) => createElement("Input", props),
  // Toggle 真身是纯样式 Pressable；测试只关心它的可访问契约与派发，故替身把 props 原样挂上。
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

function getByRole(container: TestInstance, role: string, name?: string): TestInstance {
  const matches = container.queryAll(
    (element) =>
      element.props.accessibilityRole === role &&
      (name === undefined || element.props.accessibilityLabel === name),
  );
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing ${role}: ${name ?? ""}`);
  return match;
}

function textContent(instance: TestInstance): string {
  return instance.children
    .map((child) => (typeof child === "string" ? child : textContent(child)))
    .join("");
}

function slippageInput(container: TestInstance): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === "max-slippage-input");
  const match = matches[0];
  if (match === undefined) throw new Error("Missing max slippage input");
  return match;
}

describe("TradeSettingsSheetView", () => {
  const onSelectOrderEntryMode = vi.fn();
  const onCommitMaxSlippageBps = vi.fn();
  const onChangeConfirmBeforeOrder = vi.fn();
  const onChangeConfirmMarketClose = vi.fn();
  const onChangeConfirmReverse = vi.fn();
  const onChangeHoldToCloseAll = vi.fn();
  const onChangeDisplayVerboseErrors = vi.fn();
  const onChangeTransactionDelayProtection = vi.fn();

  function render(
    renderer: ReturnType<typeof createRoot>,
    props?: {
      orderEntryMode?: "single-submit" | "dual-submit";
      maxSlippageBps?: number;
      confirmBeforeOrder?: boolean;
      confirmMarketClose?: boolean;
      confirmReverse?: boolean;
      holdToCloseAll?: boolean;
      transactionDelayProtection?: boolean;
      displayVerboseErrors?: boolean;
      spotDusting?: SpotDustingSetting;
    },
  ) {
    renderer.render(
      <TradeSettingsSheetView
        orderEntryMode={props?.orderEntryMode ?? "single-submit"}
        onSelectOrderEntryMode={onSelectOrderEntryMode}
        confirmBeforeOrder={props?.confirmBeforeOrder ?? true}
        onChangeConfirmBeforeOrder={onChangeConfirmBeforeOrder}
        confirmMarketClose={props?.confirmMarketClose ?? true}
        onChangeConfirmMarketClose={onChangeConfirmMarketClose}
        confirmReverse={props?.confirmReverse ?? true}
        onChangeConfirmReverse={onChangeConfirmReverse}
        holdToCloseAll={props?.holdToCloseAll ?? false}
        onChangeHoldToCloseAll={onChangeHoldToCloseAll}
        maxSlippageBps={props?.maxSlippageBps ?? 800}
        onCommitMaxSlippageBps={onCommitMaxSlippageBps}
        transactionDelayProtection={props?.transactionDelayProtection ?? true}
        onChangeTransactionDelayProtection={onChangeTransactionDelayProtection}
        displayVerboseErrors={props?.displayVerboseErrors ?? false}
        onChangeDisplayVerboseErrors={onChangeDisplayVerboseErrors}
        spotDusting={props?.spotDusting}
      />,
    );
  }

  beforeEach(() => {
    onSelectOrderEntryMode.mockReset();
    onCommitMaxSlippageBps.mockReset();
    onChangeConfirmBeforeOrder.mockReset();
    onChangeConfirmMarketClose.mockReset();
    onChangeConfirmReverse.mockReset();
    onChangeHoldToCloseAll.mockReset();
    onChangeDisplayVerboseErrors.mockReset();
    onChangeTransactionDelayProtection.mockReset();
  });

  it("large 档：根 flex-1 撑满，滚动区 underHeader（无 content 档 maxHeight 封顶）", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => {
      render(renderer);
    });
    const roots = renderer.container.queryAll(
      (element) =>
        element.type === "View" && String(element.props.className ?? "").includes("flex-1"),
    );
    expect(roots.length).toBeGreaterThan(0);
    const scrolls = renderer.container.queryAll((element) => element.type === "ScrollView");
    expect(scrolls).toHaveLength(1);
    expect(scrolls[0]?.props.style).toBeUndefined();
    expect(scrolls[0]?.props.underHeader).toBe(true);
  });

  it("两个模式渲染为单选项，当前值播报选中态且各带一句说明", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => {
      render(renderer);
    });

    expect(textContent(getByRole(renderer.container, "header"))).toBe("Trade settings");
    const single = getByRole(renderer.container, "radio", "Single button");
    const dual = getByRole(renderer.container, "radio", "Dual buttons");
    expect(single.props.accessibilityState).toEqual({ selected: true });
    expect(dual.props.accessibilityState).toEqual({ selected: false });
    expect(textContent(single)).toContain(
      "Select Buy / Long or Sell / Short, then place the order",
    );
    expect(textContent(dual)).toContain("Submit directly with Buy / Long or Sell / Short");
    // 行是单个可访问元素，说明只能靠 hint 朗读出来。
    expect(single.props.accessibilityHint).toBe(
      "Select Buy / Long or Sell / Short, then place the order",
    );
    expect(dual.props.accessibilityHint).toBe("Submit directly with Buy / Long or Sell / Short");
    // 两个选项归在同一个单选组下，读屏才播报「n 之 m」。
    expect(
      renderer.container.queryAll((element) => element.props.accessibilityRole === "radiogroup"),
    ).toHaveLength(1);
    // 选中打勾只挂在当前项上——UI flow 靠它判断跨开关轮次的选中态。
    expect(
      renderer.container.queryAll((element) =>
        String(element.props.testID).startsWith("order-entry-mode-checked-"),
      ).length,
    ).toBe(1);
    expect(
      renderer.container.queryAll(
        (element) => element.props.testID === "order-entry-mode-checked-single-submit",
      ),
    ).toHaveLength(1);

    await act(async () => renderer.unmount());
  });

  it("按下非选中项派发该模式；按下已选中项派发同一值且不产生别的副作用", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => {
      render(renderer);
    });

    await act(async () => getByRole(renderer.container, "radio", "Dual buttons").props.onPress());
    expect(onSelectOrderEntryMode).toHaveBeenCalledExactlyOnceWith("dual-submit");

    onSelectOrderEntryMode.mockReset();
    await act(async () => getByRole(renderer.container, "radio", "Single button").props.onPress());
    expect(onSelectOrderEntryMode).toHaveBeenCalledExactlyOnceWith("single-submit");

    await act(async () => renderer.unmount());
  });

  it("选中态跟随注入值切换，不自持内部状态", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => {
      render(renderer, { orderEntryMode: "dual-submit" });
    });

    expect(getByRole(renderer.container, "radio", "Dual buttons").props.accessibilityState).toEqual(
      { selected: true },
    );
    expect(
      getByRole(renderer.container, "radio", "Single button").props.accessibilityState,
    ).toEqual({ selected: false });
    expect(
      renderer.container.queryAll(
        (element) => element.props.testID === "order-entry-mode-checked-dual-submit",
      ),
    ).toHaveLength(1);

    await act(async () => renderer.unmount());
  });

  it("Max slippage 行展示已 hydration 的当前值，说明文案限定只作用于下单区市价单", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => render(renderer, { maxSlippageBps: 350 }));

    const input = slippageInput(renderer.container);
    expect(input.props.value).toBe("3.50");
    // 「%」是框内的兄弟文本（本格不走浮动 label 的 Field，见组件内注释）。
    expect(textContent(renderer.container)).toContain("%");
    // 框名由左列承载、框内不重复印，故可访问名称必须挂在输入本体上。
    expect(input.props.accessibilityLabel).toBe("Max slippage");
    expect(textContent(renderer.container)).toContain("Market orders from the order form only");

    await act(async () => renderer.unmount());
  });

  it("编辑期不落库，失焦才提交：百分比按共享契约转 bps，超两位小数整拒不截断（SIGLA-1314）", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => render(renderer));

    await act(async () => slippageInput(renderer.container).props.onChangeText("12.345"));
    expect(slippageInput(renderer.container).props.value).toBe("8.00");
    // 中间态不写 store：`8` 改 `0.5` 的途中若逐键落库，会把 `0`（零保护）真写进去。
    expect(onCommitMaxSlippageBps).not.toHaveBeenCalled();

    await act(async () => slippageInput(renderer.container).props.onChangeText("12.34"));
    expect(slippageInput(renderer.container).props.value).toBe("12.34");

    await act(async () => slippageInput(renderer.container).props.onBlur());
    expect(onCommitMaxSlippageBps).toHaveBeenCalledExactlyOnceWith(1234);

    await act(async () => renderer.unmount());
  });

  it("下滑关 sheet（body 直接卸载、无 blur）时兜底提交待落库的编辑值", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => render(renderer));

    await act(async () => slippageInput(renderer.container).props.onChangeText("3.5"));
    expect(onCommitMaxSlippageBps).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
    expect(onCommitMaxSlippageBps).toHaveBeenCalledExactlyOnceWith(350);
  });

  it("没有待落库编辑时卸载不写 store", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => render(renderer));
    await act(async () => renderer.unmount());
    expect(onCommitMaxSlippageBps).not.toHaveBeenCalled();
  });

  it("下界 0.01% 与上界 100% 可提交；0 / 0.001 拒收回上一有效值；超过 100% 编辑期即夹到 100.00", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => render(renderer, { maxSlippageBps: 800 }));

    // 官方拒收 0（SIGLA-1032）：规整后为 0 bps 的输入不提交，展示回到上一有效值。
    for (const zero of ["0", "0.001"]) {
      await act(async () => slippageInput(renderer.container).props.onChangeText(zero));
      await act(async () => slippageInput(renderer.container).props.onBlur());
      expect(slippageInput(renderer.container).props.value).toBe("8.00");
    }
    expect(onCommitMaxSlippageBps).not.toHaveBeenCalled();

    await act(async () => slippageInput(renderer.container).props.onChangeText("0.01"));
    await act(async () => slippageInput(renderer.container).props.onBlur());
    expect(onCommitMaxSlippageBps).toHaveBeenCalledExactlyOnceWith(1);

    onCommitMaxSlippageBps.mockReset();
    await act(async () => slippageInput(renderer.container).props.onChangeText("100"));
    await act(async () => slippageInput(renderer.container).props.onBlur());
    expect(onCommitMaxSlippageBps).toHaveBeenCalledExactlyOnceWith(10_000);

    onCommitMaxSlippageBps.mockReset();
    await act(async () => slippageInput(renderer.container).props.onChangeText("250"));
    // 越界在编辑期即夹到 100.00，落库的也是夹取后的值。
    expect(slippageInput(renderer.container).props.value).toBe("100.00");
    await act(async () => slippageInput(renderer.container).props.onBlur());
    expect(onCommitMaxSlippageBps).toHaveBeenCalledExactlyOnceWith(10_000);

    await act(async () => renderer.unmount());
  });

  it("非法 token 整串拒收：既不进编辑态也不落库；失焦后回到注入值", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => render(renderer, { maxSlippageBps: 800 }));

    for (const bad of ["abc", "-1", "1.2.3", "8%"]) {
      await act(async () => slippageInput(renderer.container).props.onChangeText(bad));
      expect(slippageInput(renderer.container).props.value).toBe("8.00");
    }
    expect(onCommitMaxSlippageBps).not.toHaveBeenCalled();

    // 中间态（清空重打）允许存在于编辑态，但空串不落库；失焦后回到注入值。
    await act(async () => slippageInput(renderer.container).props.onChangeText(""));
    expect(slippageInput(renderer.container).props.value).toBe("");
    expect(onCommitMaxSlippageBps).not.toHaveBeenCalled();
    await act(async () => slippageInput(renderer.container).props.onBlur());
    expect(slippageInput(renderer.container).props.value).toBe("8.00");

    await act(async () => renderer.unmount());
  });

  it("Confirmations 段展示 Order confirmation 行，开合态跟随注入值并播报为开关", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => render(renderer, { confirmBeforeOrder: true }));

    expect(textContent(renderer.container)).toContain("Confirmations");
    const toggle = getByRole(renderer.container, "switch", "Order confirmation");
    expect(toggle.props.accessibilityState).toEqual({ checked: true });
    expect(toggle.props.testID).toBe("order-confirmation-toggle");

    // 不自持内部状态：注入 false 就播报关。
    await act(async () => render(renderer, { confirmBeforeOrder: false }));
    expect(
      getByRole(renderer.container, "switch", "Order confirmation").props.accessibilityState,
    ).toEqual({ checked: false });

    await act(async () => renderer.unmount());
  });

  it("按开关派发取反后的值：开 → 关、关 → 开（两个方向都能走）", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => render(renderer, { confirmBeforeOrder: true }));

    await act(async () =>
      getByRole(renderer.container, "switch", "Order confirmation").props.onChange(false),
    );
    expect(onChangeConfirmBeforeOrder).toHaveBeenCalledExactlyOnceWith(false);

    onChangeConfirmBeforeOrder.mockReset();
    await act(async () => render(renderer, { confirmBeforeOrder: false }));
    await act(async () =>
      getByRole(renderer.container, "switch", "Order confirmation").props.onChange(true),
    );
    expect(onChangeConfirmBeforeOrder).toHaveBeenCalledExactlyOnceWith(true);

    await act(async () => renderer.unmount());
  });

  it("查看与编辑只经注入回调，不派发订单动作", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => render(renderer));

    await act(async () => slippageInput(renderer.container).props.onChangeText("5"));
    await act(async () => slippageInput(renderer.container).props.onBlur());
    expect(onCommitMaxSlippageBps).toHaveBeenCalledExactlyOnceWith(500);
    // 本 body 的对外出口只有这些设置回调——没有别的路能触发签名或提交。
    expect(onSelectOrderEntryMode).not.toHaveBeenCalled();
    expect(onChangeConfirmBeforeOrder).not.toHaveBeenCalled();
    expect(onChangeConfirmMarketClose).not.toHaveBeenCalled();
    expect(onChangeConfirmReverse).not.toHaveBeenCalled();
    expect(onChangeHoldToCloseAll).not.toHaveBeenCalled();
    expect(onChangeDisplayVerboseErrors).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });

  it("Confirmations 段三行齐备：Market close / Reverse position 默认「确认开启」", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => render(renderer));

    expect(textContent(renderer.container)).toContain("Market close");
    expect(textContent(renderer.container)).toContain("Reverse position");

    const marketClose = getByRole(renderer.container, "switch", "Market close");
    const reverse = getByRole(renderer.container, "switch", "Reverse position");
    // 正向语义：默认「确认开着」＝ store 的 skip 为 false。
    expect(marketClose.props.accessibilityState).toEqual({ checked: true });
    expect(reverse.props.accessibilityState).toEqual({ checked: true });
    expect(marketClose.props.testID).toBe("market-close-confirmation-toggle");
    expect(reverse.props.testID).toBe("reverse-confirmation-toggle");

    await act(async () => renderer.unmount());
  });

  it("Market close / Reverse position 两个方向都能切，且互不串台", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => render(renderer));

    // 开 → 关
    await act(async () =>
      getByRole(renderer.container, "switch", "Market close").props.onChange(false),
    );
    expect(onChangeConfirmMarketClose).toHaveBeenCalledExactlyOnceWith(false);
    expect(onChangeConfirmReverse).not.toHaveBeenCalled();
    expect(onChangeConfirmBeforeOrder).not.toHaveBeenCalled();

    onChangeConfirmMarketClose.mockReset();
    await act(async () =>
      getByRole(renderer.container, "switch", "Reverse position").props.onChange(false),
    );
    expect(onChangeConfirmReverse).toHaveBeenCalledExactlyOnceWith(false);
    expect(onChangeConfirmMarketClose).not.toHaveBeenCalled();

    // 关 → 开（单向门闭合：注入 false 后仍能切回 true）
    onChangeConfirmReverse.mockReset();
    await act(async () => render(renderer, { confirmMarketClose: false, confirmReverse: false }));
    expect(
      getByRole(renderer.container, "switch", "Market close").props.accessibilityState,
    ).toEqual({ checked: false });
    expect(getByRole(renderer.container, "switch", "Reverse position").props.accessibilityState) //
      .toEqual({ checked: false });

    await act(async () =>
      getByRole(renderer.container, "switch", "Market close").props.onChange(true),
    );
    expect(onChangeConfirmMarketClose).toHaveBeenCalledExactlyOnceWith(true);
    await act(async () =>
      getByRole(renderer.container, "switch", "Reverse position").props.onChange(true),
    );
    expect(onChangeConfirmReverse).toHaveBeenCalledExactlyOnceWith(true);

    await act(async () => renderer.unmount());
  });

  it("Hold to close all positions 行：按注入值播报，两个方向都只回调自己（SIGLA-1027）", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => render(renderer));

    const toggle = getByRole(renderer.container, "switch", "Hold to close all positions");
    expect(toggle.props.accessibilityState).toEqual({ checked: false });
    expect(toggle.props.testID).toBe("hold-to-close-all-toggle");
    await act(async () => toggle.props.onChange(true));
    expect(onChangeHoldToCloseAll).toHaveBeenCalledExactlyOnceWith(true);
    expect(onChangeConfirmMarketClose).not.toHaveBeenCalled();
    expect(onChangeConfirmReverse).not.toHaveBeenCalled();

    await act(async () => render(renderer, { holdToCloseAll: true }));
    expect(
      getByRole(renderer.container, "switch", "Hold to close all positions").props
        .accessibilityState,
    ).toEqual({ checked: true });

    await act(async () => renderer.unmount());
  });

  it("Display Verbose Errors 行播报开关语义与说明，默认注入值为 OFF", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => render(renderer));

    const toggle = getByRole(renderer.container, "switch", "Display Verbose Errors");
    expect(toggle.props.accessibilityState).toEqual({ checked: false });
    expect(toggle.props.testID).toBe("display-verbose-errors-toggle");
    expect(textContent(renderer.container)).toContain(
      "Show sanitized technical details for signing and funding failures",
    );

    await act(async () => renderer.unmount());
  });

  it("Display Verbose Errors 勾选态跟随注入值，切换派发共享偏好的写入", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => render(renderer));

    await act(async () =>
      getByRole(renderer.container, "switch", "Display Verbose Errors").props.onChange(true),
    );
    expect(onChangeDisplayVerboseErrors).toHaveBeenCalledExactlyOnceWith(true);

    onChangeDisplayVerboseErrors.mockReset();
    await act(async () => render(renderer, { displayVerboseErrors: true }));
    const toggle = getByRole(renderer.container, "switch", "Display Verbose Errors");
    expect(toggle.props.accessibilityState).toEqual({ checked: true });

    await act(async () => toggle.props.onChange(false));
    expect(onChangeDisplayVerboseErrors).toHaveBeenCalledExactlyOnceWith(false);

    await act(async () => renderer.unmount());
  });

  it("Transaction Delay Protection 勾选态跟随注入值（默认开），切换派发共享偏好的写入", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => render(renderer));

    const toggle = getByRole(renderer.container, "switch", "Transaction Delay Protection");
    expect(toggle.props.accessibilityState).toEqual({ checked: true });
    await act(async () => toggle.props.onChange(false));
    expect(onChangeTransactionDelayProtection).toHaveBeenCalledExactlyOnceWith(false);

    await act(async () => render(renderer, { transactionDelayProtection: false }));
    expect(
      getByRole(renderer.container, "switch", "Transaction Delay Protection").props
        .accessibilityState,
    ).toEqual({ checked: false });

    await act(async () => renderer.unmount());
  });

  it("Spot Dusting：未注入（未连接钱包）不渲染；注入后勾选态 / 禁用态跟随服务端值，切换派发目标值", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => render(renderer));
    expect(
      renderer.container.queryAll((element) => element.props.testID === "spot-dusting-toggle"),
    ).toHaveLength(0);

    const onChange = vi.fn();
    await act(async () =>
      render(renderer, { spotDusting: { enabled: true, disabled: false, onChange } }),
    );
    const toggle = getByRole(renderer.container, "switch", "Auto-convert dust");
    expect(toggle.props.accessibilityState).toEqual({ checked: true });
    expect(toggle.props.disabled).toBe(false);
    await act(async () => toggle.props.onChange(false));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(textContent(renderer.container)).toContain(
      "Daily convert unsellable small spot balances to USDC (≤ $1)",
    );

    await act(async () =>
      render(renderer, { spotDusting: { enabled: false, disabled: true, onChange } }),
    );
    const loading = getByRole(renderer.container, "switch", "Auto-convert dust");
    expect(loading.props.accessibilityState).toEqual({ checked: false });
    expect(loading.props.disabled).toBe(true);

    await act(async () => renderer.unmount());
  });
});
