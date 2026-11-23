// eslint-disable-next-line import-x/no-extraneous-dependencies -- test harness 初始化 @lingui/react 的 peer i18n 实例。
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ChartErrorBoundary } from "./ChartErrorBoundary";

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

/**
 * 回归（SIGLA-82）：TradingView vendor 抛错（"Value is null" 一族）曾一路冒泡到页面级
 * ErrorBoundary 崩整页。本边界必须把爆炸半径收在图表区内。
 */
describe("ChartErrorBoundary", () => {
  it("子树抛错时降级为图表区内 fallback，不向上冒泡", () => {
    // React 会把边界内的错误重复打到 console.error——静音以免测试输出误导。
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const Bomb = (): never => {
      throw new Error("Value is null");
    };

    expect(() => {
      render(
        <I18nProvider i18n={i18n}>
          <ChartErrorBoundary>
            <Bomb />
          </ChartErrorBoundary>
        </I18nProvider>,
      );
    }).not.toThrow();

    // getBy* 找不到即抛——truthy 断言足矣（widgets 未装 jest-dom matcher）。
    expect(screen.getByTestId("chart-error-fallback")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload chart" })).toBeTruthy();
    consoleError.mockRestore();
  });
});
