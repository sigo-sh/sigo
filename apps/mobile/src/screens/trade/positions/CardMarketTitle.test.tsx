// 卡片市场身份入口的共享 presentation 契约（SIGLA-512）：三张卡（持仓 / 挂单 / TWAP）共用同一控件，
// 故 a11y role / 名、可见 canonical 市场名、热区与 pressed feedback、以及「未解析市场不发布入口」
// 这几条只在这里证一次；各卡的行装配层另证「press 交出本行 canonical coin」。
import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { PerpMarket } from "@sigla/perps/testing";

import { CardMarketTitle } from "./CardMarketTitle";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
/** 展开 ICU 单花括号占位符：Lingui 运行时会做，mock 不做的话 a11y 名断言只能看到 `{market}`。 */
function translate(
  descriptor: { message?: string; id?: string; values?: Record<string, unknown> } | string,
): string {
  if (typeof descriptor === "string") return descriptor;
  const message = descriptor.message ?? descriptor.id ?? "";
  const values = descriptor.values ?? {};
  return message.replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in values ? String(values[key]) : whole,
  );
}
vi.mock("@lingui/react", () => ({
  Trans: "Trans",
  useLingui: () => ({ _: translate, i18n: { _: translate } }),
}));

const ETH = new PerpMarket({
  coin: "ETH",
  assetIndex: 2,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

function render(market: PerpMarket | undefined, onSelectMarket: (coin: string) => void) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => {
    renderer.render(
      <CardMarketTitle
        coin="ETH"
        market={market}
        testID="card-market"
        onSelectMarket={onSelectMarket}
      />,
    );
  });
  return renderer;
}

function entry(container: TestInstance): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === "card-market");
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error("Missing testID: card-market");
  return match;
}

describe("CardMarketTitle 已解析市场（SIGLA-512）", () => {
  it("button role + `Switch to <displayName>` a11y 名 + canonical 可见名", () => {
    const renderer = render(ETH, vi.fn());

    const target = entry(renderer.container);
    expect(target.props.accessibilityRole).toBe("button");
    expect(target.props.accessibilityLabel).toBe("Switch to ETH-USDC");
    const label = target.queryAll((element) => element.type === "Text")[0];
    expect(label?.props.children).toBe("ETH-USDC");
    act(() => renderer.unmount());
  });

  it("实用触控范围 + pressed feedback：热区靠 hitSlop 撑开，按下有透明度反馈", () => {
    const renderer = render(ETH, vi.fn());

    const target = entry(renderer.container);
    expect(target.props.hitSlop).toBe(8);
    expect(String(target.props.className)).toContain("active:opacity-60");
    act(() => renderer.unmount());
  });

  it("press 交出本控件自己的 canonical coin，不收无参闭包", () => {
    // 目标由控件出、不由调用方另写一份：否则「念的市场」与「选的市场」能各写各的而类型不报错。
    const onSelectMarket = vi.fn();
    const renderer = render(ETH, onSelectMarket);

    act(() => entry(renderer.container).props.onPress());
    act(() => entry(renderer.container).props.onPress());

    // 同一入口连点两次照样两次回调：等值 no-op 归 activeMarket store 的中央 guard，控件不加分支。
    expect(onSelectMarket.mock.calls).toEqual([["ETH"], ["ETH"]]);
    act(() => renderer.unmount());
  });
});

describe("CardMarketTitle 未解析市场（SIGLA-512）", () => {
  it("不发布可点击入口（无 button role / 无 onPress），但保留可辨认的 coin 身份", () => {
    const onSelectMarket = vi.fn();
    const renderer = render(undefined, onSelectMarket);

    const target = entry(renderer.container);
    expect(target.type).toBe("Text");
    expect(target.props.accessibilityRole).toBeUndefined();
    expect(target.props.onPress).toBeUndefined();
    expect(target.props.children).toBe("ETH-USD");
    expect(onSelectMarket).not.toHaveBeenCalled();
    act(() => renderer.unmount());
  });
});
