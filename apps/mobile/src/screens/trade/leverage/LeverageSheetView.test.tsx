// SIGLA-868：± 步进 / 数字框 / 滑块 / 刻度行必须驱动同一个 selected-leverage 通道——容器正是拿这个值
// 去要 tier 投影，任一条分叉，金额就会滞后一档。
import React, { act } from "react";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PerpMarket } from "@sigla/perps/testing";

import { LeverageSheetView } from "./LeverageSheetView";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("@lingui/react", () => ({
  Trans: ({
    id,
    message,
    values,
  }: {
    id: string;
    message?: string;
    values?: Record<string, unknown>;
  }) =>
    (message ?? id).replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key] ?? `{${key}}`)),
  useLingui: () => ({
    _: (message: string | { id: string; message?: string }) =>
      typeof message === "string" ? message : (message.message ?? message.id),
  }),
}));
vi.mock("./LeverageTierNote", () => ({ LeverageTierNote: () => null }));
vi.mock("./LeverageStepper", () => ({
  LeverageStepper: (props: Record<string, unknown>) =>
    React.createElement("LeverageStepper", props),
}));
vi.mock("../../../ui", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    Button: ({ children, ...props }: { children?: unknown }) =>
      React.createElement("Button", { ...props, cta: children } as object),
    PercentSlider: (props: Record<string, unknown>) => React.createElement("PercentSlider", props),
  };
});

const AVAX = new PerpMarket({
  coin: "AVAX",
  assetIndex: 2,
  szDecimals: 2,
  maxLeverage: 10,
  onlyIsolated: false,
  isDelisted: false,
  marginTiers: [
    { lowerBound: new BigNumber(0), maxLeverage: 10 },
    { lowerBound: new BigNumber(10000), maxLeverage: 5 },
  ],
});

const ETH = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
  marginTiers: [
    { lowerBound: new BigNumber(0), maxLeverage: 25 },
    { lowerBound: new BigNumber(20000), maxLeverage: 10 },
    { lowerBound: new BigNumber(50000), maxLeverage: 5 },
  ],
});

function findOne(container: TestInstance, type: string, predicate?: (e: TestInstance) => boolean) {
  const matches = container.queryAll((e) => e.type === type && (predicate?.(e) ?? true));
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

function collectText(node: TestInstance | string): string {
  if (typeof node === "string") return node;
  return node.children.map(collectText).join(" ");
}

describe("LeverageSheetView", () => {
  const onChange = vi.fn();
  const onConfirm = vi.fn();

  beforeEach(() => {
    onChange.mockReset();
    onConfirm.mockReset();
  });

  async function render(
    leverage: number,
    market: PerpMarket = ETH,
    cta: { disabled?: boolean; isPending?: boolean } = {},
    currentLeverage = leverage,
  ) {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => {
      renderer.render(
        <LeverageSheetView
          market={market}
          leverage={leverage}
          currentLeverage={currentLeverage}
          maxPositionNotional={market.maxPositionNotionalAtLeverage(leverage)}
          disabled={cta.disabled ?? false}
          isPending={cta.isPending ?? false}
          onChange={onChange}
          onConfirm={onConfirm}
        />,
      );
    });
    return renderer;
  }

  it.each([1, ETH.maxLeverage])("%ix 时常驻强平风险提示", async (leverage) => {
    const renderer = await render(leverage);
    const riskNote = findOne(
      renderer.container,
      "Text",
      (e) => e.props.testID === "leverage-risk-note",
    );

    expect(collectText(riskNote)).toBe(
      "Note that setting a higher leverage increases the risk of liquidation.",
    );
    await act(async () => renderer.unmount());
  });

  it("副标题印市场名与挂载时的权威杠杆，不随本地 pending 变化", async () => {
    const renderer = await render(13, ETH, {}, 25);

    expect(collectText(renderer.container)).toContain("ETH-USDC · current leverage 25x");
    await act(async () => renderer.unmount());
  });

  it("步进件走 selected-leverage 通道", async () => {
    const renderer = await render(13);
    const stepper = findOne(renderer.container, "LeverageStepper");

    expect(stepper.props.leverage).toBe(13);
    expect(stepper.props.maxLeverage).toBe(25);
    await act(async () => (stepper.props as { onChange: (lev: number) => void }).onChange(20));

    expect(onChange).toHaveBeenCalledWith(20);
    await act(async () => renderer.unmount());
  });

  it("slider 走同一条通道，百分比按 max leverage 线性映射回整数杠杆", async () => {
    const renderer = await render(25);
    const slider = findOne(renderer.container, "PercentSlider");

    await act(async () => slider.props.onChange(50));

    // 1 + 0.5 * (25 - 1) = 13
    expect(onChange).toHaveBeenCalledWith(13);
    await act(async () => renderer.unmount());
  });

  it("刻度行按 market.maxLeverage 产出等分档位（ETH max=25 ⇒ 1/6/13/19/25）", async () => {
    const renderer = await render(10, ETH);

    expect(collectText(renderer.container)).toContain("1x 6x 13x 19x 25x");
    await act(async () => renderer.unmount());
  });

  it("AVAX max=10 时刻度行相应换档（1/3/5/8/10）", async () => {
    const renderer = await render(5, AVAX);

    expect(collectText(renderer.container)).toContain("1x 3x 5x 8x 10x");
    await act(async () => renderer.unmount());
  });

  // SIGLA-498：Confirm 的可按性只由成品写动作说了算，本体不再自己判一次。
  it("成品写动作 disabled 时 Confirm 不可按", async () => {
    const renderer = await render(10, ETH, { disabled: true });

    expect(findOne(renderer.container, "Button").props.disabled).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("空闲态 Confirm 恒静态文案（不再随所选杠杆变化）", async () => {
    const renderer = await render(13, ETH);

    // 空闲态 cta 是未挂载的 <Trans> 元素（Button mock 只转发 children，不渲染）——断言编译期
    // 固化的 message 源文案，而不是像 pending 态那样断言已求值的字符串。
    const cta = findOne(renderer.container, "Button").props.cta as { props: { message: string } };
    expect(cta.props.message).toBe("Confirm");
    await act(async () => renderer.unmount());
  });

  it("提交中时 Confirm 换成 Submitting 文案", async () => {
    const renderer = await render(10, ETH, { disabled: true, isPending: true });

    expect(findOne(renderer.container, "Button").props.cta).toBe("Submitting…");
    await act(async () => renderer.unmount());
  });
});
