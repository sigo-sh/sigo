// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TradeChartHost } from "./TradeChartHost";

// host 只需要壳注入的主题 / 语言 / 配色，三者与本票断言无关，钉成常量免去起真 store。
vi.mock("@/platform/theme/theme", () => ({
  useThemeStore: (selector: (s: { theme: string }) => unknown) => selector({ theme: "dark" }),
}));
vi.mock("@/platform/i18n/localeStore", () => ({
  useLocaleLang: () => "en-US",
}));
vi.mock("@sigla/trade-settings", () => ({
  useCandleColors: () => undefined,
}));

afterEach(cleanup);

describe("TradeChartHost 加载占位", () => {
  /**
   * 没有绑定件发布 spec 时（等 HL `meta` 回来的那一段），格子里必须是占位卡片本体，
   * 而不是真 widget 的 testid——后者会让 e2e 的「图表可见」在纯占位态就绿。
   */
  it("spec 未发布时渲染占位卡片、不渲染图表容器", () => {
    render(<TradeChartHost />);

    expect(screen.getByTestId("chart-loading")).toBeTruthy();
    expect(screen.queryByTestId("trading-view-chart")).toBeNull();
  });
});
