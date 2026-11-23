import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { expect, it } from "vitest";

import { SizeFieldDisplayProvider, useSizeFieldDisplay } from "./sizeFieldDisplay";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function DisplayProbe() {
  const { display, showRatio } = useSizeFieldDisplay();
  return createElement("DisplayProbe", { display, showRatio });
}

function probe(container: TestInstance): TestInstance {
  const node = container.queryAll((element) => element.props.display !== undefined)[0];
  if (node === undefined) throw new Error("显示探针未挂载");
  return node;
}

it("百分比显示中的输入清空后回到空数量态，再请求 ratio 也不印 0%（SIGLA-1162）", () => {
  const renderer = createRoot();
  const render = (amountValue: string, percent: number) =>
    renderer.render(
      <SizeFieldDisplayProvider
        identity="ETH:account"
        source={{
          subscribe: () => () => undefined,
          readAmountValue: () => amountValue,
          readPercent: () => percent,
        }}
      >
        <DisplayProbe />
      </SizeFieldDisplayProvider>,
    );

  act(() => render("0.01", 100));
  act(() => probe(renderer.container).props.showRatio());
  expect(probe(renderer.container).props.display).toEqual({ kind: "ratio", percent: 100 });

  act(() => render("", 0));
  act(() => probe(renderer.container).props.showRatio());
  expect(probe(renderer.container).props.display).toEqual({ kind: "amount", value: "" });
  act(() => renderer.unmount());
});
