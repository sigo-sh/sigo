// 字号阶梯的定档规则闸（mobile ADR-0186「定档原则」/ web ADR-0223 决策 1）：改档时规则被破坏要在源上红，而不是等截图对稿。
import { MOBILE_TYPE_RAMP, WEB_TYPE_RAMP } from "./rules";

const steps = Object.entries(MOBILE_TYPE_RAMP);
/** Hanken Grotesk 的 hhea 自然行高比（ADR-0186）：文字档行高 = 字号 × 它就近取整。 */
const SANS_NATURAL_LINE_HEIGHT = 1.303;
/** ≥ 这个字号是展示档，行高收紧。 */
const DISPLAY_FROM = 24;

describe("mobile 字号阶梯（ADR-0186）", () => {
  it("取值全是整数 px——半像素不进阶梯", () => {
    for (const [name, step] of steps) {
      expect(Number.isInteger(step.size), name).toBe(true);
      expect(Number.isInteger(step.lineHeight), name).toBe(true);
    }
  });

  it("按声明顺序字号严格递增（档名顺序即密度层顺序）", () => {
    const sizes = steps.map(([, step]) => step.size);
    expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
    expect(new Set(sizes).size).toBe(sizes.length);
  });

  it("文字档行高 = 字体自然行高就近取整（单行文字相对不设 lineHeight 零垂直位移）", () => {
    for (const [name, step] of steps.filter(([, step]) => step.size < DISPLAY_FROM)) {
      expect(step.lineHeight, name).toBe(Math.round(step.size * SANS_NATURAL_LINE_HEIGHT));
    }
  });

  it("展示档行高收紧到 1.2 – 1.25 且取偶数", () => {
    for (const [name, step] of steps.filter(([, step]) => step.size >= DISPLAY_FROM)) {
      expect(step.lineHeight % 2, name).toBe(0);
      expect(step.lineHeight / step.size, name).toBeGreaterThanOrEqual(1.2);
      expect(step.lineHeight / step.size, name).toBeLessThanOrEqual(1.25);
    }
  });

  it("每档都写了用途", () => {
    for (const [name, step] of steps) expect(step.usage.length, name).toBeGreaterThan(0);
  });
});

describe("web 字号阶梯（ADR-0223 决策 1）", () => {
  const webSteps = Object.entries(WEB_TYPE_RAMP);

  it("档位与 ADR-0223 表逐档一致（size / lineHeight，px）", () => {
    expect(
      Object.fromEntries(webSteps.map(([name, step]) => [name, [step.size, step.lineHeight]])),
    ).toEqual({
      caption: [11, 16],
      label: [12, 16],
      body: [13, 18],
      "body-lg": [14, 20],
      title: [16, 22],
      "title-lg": [18, 24],
      headline: [20, 28],
      "display-sm": [24, 32],
      display: [30, 36],
      "display-lg": [36, 44],
    });
  });

  it("按声明顺序字号严格递增，行高不小于字号", () => {
    const sizes = webSteps.map(([, step]) => step.size);
    expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
    expect(new Set(sizes).size).toBe(sizes.length);
    for (const [name, step] of webSteps) {
      expect(step.lineHeight, name).toBeGreaterThanOrEqual(step.size);
    }
  });

  it("同名角色与 mobile 一致，web 只多一档 body-lg", () => {
    const mobile = Object.keys(MOBILE_TYPE_RAMP);
    expect(webSteps.map(([name]) => name).filter((name) => name !== "body-lg")).toEqual(mobile);
  });

  it("每档都写了用途", () => {
    for (const [name, step] of webSteps) expect(step.usage.length, name).toBeGreaterThan(0);
  });
});
