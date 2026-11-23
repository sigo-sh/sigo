import { describe, expect, it } from "vitest";

import { BUTTON_SIZES, BUTTON_VARIANTS, type ButtonSize, type ButtonVariant } from "./controls";

describe("按钮词表契约（ADR-0331 §5）", () => {
  it("variant 词表恰为 10 个、无重复", () => {
    expect(BUTTON_VARIANTS).toHaveLength(10);
    expect(new Set(BUTTON_VARIANTS).size).toBe(BUTTON_VARIANTS.length);
  });

  it("size 词表恰为 small / regular / large", () => {
    expect([...BUTTON_SIZES]).toEqual(["small", "regular", "large"]);
  });

  // 两壳各写 `satisfies Record<ButtonVariant, …>` / `Record<ButtonSize, …>`：少实现一个名字 tsc 即红。
  // 这两处 `@ts-expect-error` 是证明——契约若失效（词表放宽成 string）指令变「未使用」，tsc 就红。
  it("少实现一个 variant / size 在类型上是错误（由 tsc 判，运行时只确认对象在）", () => {
    const missingVariant = {
      primary: "",
      secondary: "",
      outline: "",
      ghost: "",
      link: "",
      destructive: "",
      buy: "",
      sell: "",
      outcomeYes: "",
      // @ts-expect-error 缺 outcomeNo
    } satisfies Record<ButtonVariant, string>;
    const missingSize = {
      small: 1,
      regular: 2,
      // @ts-expect-error 缺 large
    } satisfies Record<ButtonSize, number>;
    expect(Object.keys(missingVariant)).toHaveLength(9);
    expect(Object.keys(missingSize)).toHaveLength(2);
  });

  it("多写一个未知 variant 也是类型错误", () => {
    const extra = {
      primary: "",
      secondary: "",
      outline: "",
      ghost: "",
      link: "",
      destructive: "",
      buy: "",
      sell: "",
      outcomeYes: "",
      outcomeNo: "",
      // @ts-expect-error 词表外的名字
      accent: "",
    } satisfies Record<ButtonVariant, string>;
    expect(Object.keys(extra)).toHaveLength(11);
  });
});
