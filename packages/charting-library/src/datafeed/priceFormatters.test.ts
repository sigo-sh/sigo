import { afterEach, describe, expect, it } from "vitest";

import { DEFAULT_NUMBER_FORMAT, numberFormatConfig } from "@sigla/shared-kernel";

import type { ISymbolValueFormatter, LibrarySymbolInfo } from "../index";
import { CUSTOM_FORMATTERS } from "./priceFormatters";
import type { CandleLibrarySymbolInfo } from "./types";

// vendor v27 的订单线只传 symbolInfo（SIGLA-955），与声明的两参签名不符。
const callSingleArg = CUSTOM_FORMATTERS.priceFormatterFactory as unknown as (
  symbolInfo: CandleLibrarySymbolInfo | null,
) => ISymbolValueFormatter | null;

describe("CUSTOM_FORMATTERS", () => {
  afterEach(() => {
    numberFormatConfig.set(DEFAULT_NUMBER_FORMAT);
  });

  it("ETH/BTC 价格按 minTick 精度保留小数位并添加千分位", () => {
    const factory = CUSTOM_FORMATTERS.priceFormatterFactory;
    const ethFormatter = factory?.(null, "10,1,false");
    const btcFormatter = factory?.(null, "1,1,false");

    expect(ethFormatter?.format(1910.1)).toBe("1,910.1");
    expect(btcFormatter?.format(64_229)).toBe("64,229");
  });

  it("价格轴读 kernel 数字格式门面：切档后同一 formatter 立即按新分隔符出数（SIGLA-1038）", () => {
    const ethFormatter = CUSTOM_FORMATTERS.priceFormatterFactory?.(null, "10,1,false");

    numberFormatConfig.set("1.234,56");
    expect(ethFormatter?.format(2707.4)).toBe("2.707,4");
    expect(ethFormatter?.format(2707.4, true)).toBe("+2.707,4");
    numberFormatConfig.set("1 234,56");
    expect(ethFormatter?.format(-12345.6)).toBe("-12\u00a0345,6");
  });

  it("非十进制 pricescale 回退 vendor formatter，避免猜错小数位", () => {
    const factory = CUSTOM_FORMATTERS.priceFormatterFactory;

    expect(factory?.(null, "20,1,false")).toBeNull();
  });

  it.each([
    ["perp", -25.5, "-25.500"],
    ["perp", -324, "-324.00"],
    ["perp", -0.00279, "-0.002790"],
    ["perp", 0, "0.000000"],
    ["perp", 2434.4, "2,434.4"],
    ["perp", 9.99995, "10.0000"],
    ["perp", -9.99995, "-10.0000"],
    ["perp", 10, "10.000"],
    ["spot", 0.00000012, "0.00000012"],
    ["spot", 0, "0.00000000"],
    ["outcome", 0, "0.00000"],
    ["outcome", 0.5, "0.50000"],
  ] as const)("web %s 的 %s 按原值量级补齐为 %s", (marketKind, price, expected) => {
    const symbolInfo = { pricescale: 10, marketKind } as CandleLibrarySymbolInfo;
    const factory = CUSTOM_FORMATTERS.priceFormatterFactory;
    expect(factory?.(symbolInfo, "default")?.format(price)).toBe(expected);
    // 网格 minTick 不决定文字精度；订单线的单参调用也必须走逐值展示。
    expect(factory?.(symbolInfo, "100,1,false")?.format(price)).toBe(expected);
    expect(callSingleArg(symbolInfo)?.format(price)).toBe(expected);
  });

  it("web 逐值 formatter 保留数字分隔符与正号，fractional 仍回退 vendor", () => {
    const symbolInfo = { pricescale: 10, marketKind: "perp" } as CandleLibrarySymbolInfo;
    const factory = CUSTOM_FORMATTERS.priceFormatterFactory;
    const formatter = factory?.(symbolInfo, "default");
    numberFormatConfig.set("1.234,56");
    expect(formatter?.format(25.5, true)).toBe("+25,500");
    expect(formatter?.format(-25.5, true)).toBe("-25,500");
    expect(formatter?.format(0, true)).toBe("0,000000");
    expect(factory?.(symbolInfo, "10,1,true")).toBeNull();
    expect(factory?.({ ...symbolInfo, fractional: true }, "default")).toBeNull();
  });

  describe("vendor 单参调用（SIGLA-955）", () => {
    const symbolInfoWith = (patch: Partial<LibrarySymbolInfo>) =>
      ({ pricescale: 100, minmov: 1, ...patch }) as LibrarySymbolInfo;

    it("按 symbolInfo.pricescale 推小数位（仓位线 / 挂单线标签与价格轴同精度）", () => {
      expect(callSingleArg(symbolInfoWith({ pricescale: 100 }))?.format(1910.1)).toBe("1,910.10");
    });

    it("symbolInfo 缺失 / 非十进制 pricescale / fractional 时回退 vendor formatter，不抛", () => {
      expect(() => callSingleArg(null)).not.toThrow();
      expect(callSingleArg(null)).toBeNull();
      expect(callSingleArg(symbolInfoWith({ pricescale: 20 }))).toBeNull();
      expect(callSingleArg(symbolInfoWith({ fractional: true }))).toBeNull();
    });
  });
});
