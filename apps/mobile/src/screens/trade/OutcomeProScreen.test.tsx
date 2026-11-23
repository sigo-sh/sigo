import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { OutcomeProScreen } from "./OutcomeProScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  surfaceProps: undefined as
    undefined | { readonly tabScrollToTop?: "trade" | null; readonly budget: unknown },
}));

vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    t: (value: unknown) =>
      typeof value === "string" ? value : ((value as { message?: string }).message ?? ""),
    _: (value: unknown) =>
      typeof value === "string" ? value : ((value as { message?: string }).message ?? ""),
  }),
}));
vi.mock("../../ui", () => ({
  Screen: "Screen",
  Header: (props: Record<string, unknown>) => createElement("Header", props),
}));
vi.mock("../../platform/navigation/ScreenDemandBoundary", () => ({
  ScreenDemandBoundary: ({ children }: { readonly children: unknown }) => children,
}));
vi.mock("../../platform/navigation/ScreenErrorBoundary", () => ({
  ScreenErrorBoundary: ({ children }: { readonly children: unknown }) => children,
}));
vi.mock("./market-data/order-book/useBookColumnBudget", () => ({
  useBookColumnBudget: () => ({
    columnBudget: 320,
    onViewportLayout: () => undefined,
    onOrderFormLayout: () => undefined,
  }),
}));
vi.mock("./OutcomeTradeSurface", () => ({
  OutcomeTradeSurface: (props: { tabScrollToTop?: "trade" | null; budget: unknown }) => {
    mocks.surfaceProps = props;
    return null;
  },
}));

describe("OutcomeProScreen", () => {
  beforeEach(() => {
    mocks.surfaceProps = undefined;
  });

  it("Pro 屏复用原交易面，但不认领 tab 的「二次点按回顶」槽", async () => {
    const renderer = createRoot();
    await act(async () => renderer.render(createElement(OutcomeProScreen)));

    expect(mocks.surfaceProps?.tabScrollToTop).toBeNull();
    expect(mocks.surfaceProps?.budget).toEqual(expect.objectContaining({ columnBudget: 320 }));
    await act(async () => renderer.unmount());
  });
});
