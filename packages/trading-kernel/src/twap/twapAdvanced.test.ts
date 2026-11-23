import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  encodeTwapDetails,
  resolveTwapAdvanced,
  type TwapAdvancedDraft,
  type TwapAdvancedTickPort,
} from "./twapAdvanced";

/** 两位小数 tick：够覆盖合法 / 非法 / 规整方向。 */
const ticks: TwapAdvancedTickPort = {
  isValidPriceTick: (value) => /^\d+(\.\d{1,2})?$/.test(value),
  roundToValidTick: (value, side) =>
    value.decimalPlaces(2, side === "buy" ? BigNumber.ROUND_FLOOR : BigNumber.ROUND_CEIL).toFixed(),
};

const base: TwapAdvancedDraft = {
  enabled: true,
  side: "buy",
  triggerPrice: "",
  maxPrice: "",
  minPrice: "",
};

/** `referencePrice` 传 null = 缺参考价（默认参数吞不掉 undefined，故用 null 表意）。 */
const resolve = (draft: Partial<TwapAdvancedDraft>, referencePrice: string | null = "100") =>
  resolveTwapAdvanced(
    { ...base, ...draft },
    { ticks, referencePrice: referencePrice ?? undefined },
  );

describe("resolveTwapAdvanced", () => {
  it("关闭时隔离隐藏值", () => {
    expect(resolve({ enabled: false, triggerPrice: "abc", maxPrice: "1" })).toEqual({
      invalidTrigger: false,
      invalidPriceBound: false,
    });
  });

  it("buy 只取 Max、忽略 Min；sell 只取 Min、忽略 Max", () => {
    expect(resolve({ side: "buy", maxPrice: "120", minPrice: "1" }).priceBound).toBe("120");
    expect(resolve({ side: "sell", maxPrice: "1000", minPrice: "80" }).priceBound).toBe("80");
  });

  it("只填 trigger：above 随参考价方向，价格按 side 规整", () => {
    expect(resolve({ triggerPrice: "110.5" }).trigger).toEqual({ price: "110.5", above: true });
    expect(resolve({ side: "sell", triggerPrice: "90" }).trigger).toEqual({
      price: "90",
      above: false,
    });
  });

  it("只填 bound：不带 trigger", () => {
    const result = resolve({ maxPrice: "120" });
    expect(result.trigger).toBeUndefined();
    expect(result).toMatchObject({ priceBound: "120", invalidPriceBound: false });
  });

  it("tick 非法 / 非正数：对应槽位报错", () => {
    expect(resolve({ triggerPrice: "1.234" }).invalidTrigger).toBe(true);
    expect(resolve({ triggerPrice: "0" }).invalidTrigger).toBe(true);
    expect(resolve({ maxPrice: "1.234" }).invalidPriceBound).toBe(true);
  });

  it("缺参考价：填了 trigger 非法；只填 bound 无法评估也非法", () => {
    expect(resolve({ triggerPrice: "110" }, null).invalidTrigger).toBe(true);
    expect(resolve({ maxPrice: "120" }, null).invalidPriceBound).toBe(true);
    expect(resolve({ triggerPrice: "110" }, "0").invalidTrigger).toBe(true);
  });

  it("缺参考价但两槽都空：不拦", () => {
    expect(resolve({}, null)).toEqual({ invalidTrigger: false, invalidPriceBound: false });
  });

  it("dead-on-arrival：无 trigger 时 buy Max < 参考价；等于不算", () => {
    expect(resolve({ maxPrice: "99" }).invalidPriceBound).toBe(true);
    expect(resolve({ maxPrice: "100" }).invalidPriceBound).toBe(false);
  });

  it("dead-on-arrival：有 trigger 时 buy Max <= trigger", () => {
    expect(resolve({ triggerPrice: "110", maxPrice: "110" }).invalidPriceBound).toBe(true);
    expect(resolve({ triggerPrice: "110", maxPrice: "111" }).invalidPriceBound).toBe(false);
  });

  it("dead-on-arrival：sell 对称（Min >= 参考价 / trigger）", () => {
    expect(resolve({ side: "sell", minPrice: "101" }).invalidPriceBound).toBe(true);
    expect(resolve({ side: "sell", minPrice: "100" }).invalidPriceBound).toBe(false);
    expect(resolve({ side: "sell", triggerPrice: "90", minPrice: "90" }).invalidPriceBound).toBe(
      true,
    );
    expect(resolve({ side: "sell", triggerPrice: "90", minPrice: "89" }).invalidPriceBound).toBe(
      false,
    );
  });
});

describe("encodeTwapDetails", () => {
  it("两槽都空不发 details", () => {
    expect(encodeTwapDetails({})).toBeUndefined();
  });

  it("只 trigger / 只 bound / 两者都有，缺槽为 null", () => {
    expect(encodeTwapDetails({ trigger: { price: "127.5", above: true } })).toEqual({
      t: { p: "127.5", a: true },
      s: null,
    });
    expect(encodeTwapDetails({ priceBound: "139" })).toEqual({ t: null, s: "139" });
    expect(
      encodeTwapDetails({ trigger: { price: "127.5", above: true }, priceBound: "139" }),
    ).toEqual({ t: { p: "127.5", a: true }, s: "139" });
  });
});
