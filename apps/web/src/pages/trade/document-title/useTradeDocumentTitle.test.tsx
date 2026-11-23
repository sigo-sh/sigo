import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { useTradeDocumentTitle } from "./useTradeDocumentTitle";

interface TitleProps {
  readonly fallbackTitle: string;
  readonly formattedPrice: string | undefined;
  readonly marketLabel: string;
}

describe("useTradeDocumentTitle", () => {
  beforeEach(() => {
    document.title = "Sigla";
  });

  it("无行情显示静态标题，首个格式化成交价到达后更新 tab", () => {
    const initialProps: TitleProps = {
      fallbackTitle: "ETH-USDC - Trade ETH Perpetual Futures | Sigla",
      formattedPrice: undefined,
      marketLabel: "ETH-USDC",
    };
    const { rerender } = renderHook((props: TitleProps) => useTradeDocumentTitle(props), {
      initialProps,
    });

    expect(document.title).toBe(initialProps.fallbackTitle);

    act(() => {
      rerender({ ...initialProps, formattedPrice: "3,125.4" });
    });
    expect(document.title).toBe("$3,125.4 | ETH-USDC | Sigla");
  });

  it("切币先清除旧价格，直到新交易对价格到达", () => {
    const ethProps: TitleProps = {
      fallbackTitle: "ETH-USDC - Trade ETH Perpetual Futures | Sigla",
      formattedPrice: "3,125.4",
      marketLabel: "ETH-USDC",
    };
    const { rerender } = renderHook((props: TitleProps) => useTradeDocumentTitle(props), {
      initialProps: ethProps,
    });

    act(() => {
      rerender({
        fallbackTitle: "BTC-USDC - Trade BTC Perpetual Futures | Sigla",
        formattedPrice: undefined,
        marketLabel: "BTC-USDC",
      });
    });
    expect(document.title).toBe("BTC-USDC - Trade BTC Perpetual Futures | Sigla");
  });

  it("卸载时恢复静态标题，但不覆盖路由已经写入的新页面标题", () => {
    const props: TitleProps = {
      fallbackTitle: "ETH-USDC - Trade ETH Perpetual Futures | Sigla",
      formattedPrice: "3,125.4",
      marketLabel: "ETH-USDC",
    };
    const first = renderHook(() => useTradeDocumentTitle(props));

    first.unmount();
    expect(document.title).toBe(props.fallbackTitle);

    const second = renderHook(() => useTradeDocumentTitle(props));
    document.title = "Portfolio | Sigla";
    second.unmount();
    expect(document.title).toBe("Portfolio | Sigla");
  });
});
