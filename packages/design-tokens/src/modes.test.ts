import {
  capsuleRadius,
  COLOR_TOKENS,
  concentricRadius,
  CONTROL_HEIGHTS,
  ELEVATION,
  isAbsent,
  MODES,
  type ModeValues,
} from "./index";

describe("mode 完备性", () => {
  it("缺任一 mode 的值，tsc 报错（类型强制，AC）", () => {
    const missingMobileLight = {
      "web-dark": "#000000",
      "web-light": "#ffffff",
      "mobile-dark": "#000000",
    };
    // @ts-expect-error —— 少了 "mobile-light"：check-types 若不报错，这行的 expect-error 本身会报错
    const values: ModeValues = missingMobileLight;
    expect(Object.keys(values)).not.toContain("mobile-light");
  });

  it("每个颜色 token 运行期也四档齐全", () => {
    for (const [name, token] of Object.entries(COLOR_TOKENS)) {
      expect(Object.keys(token.values).sort(), name).toEqual([...MODES].sort());
    }
    for (const [name, values] of Object.entries(ELEVATION)) {
      expect(Object.keys(values).sort(), name).toEqual([...MODES].sort());
    }
  });

  it("absent 必须写理由", () => {
    for (const token of Object.values(COLOR_TOKENS)) {
      for (const value of Object.values(token.values)) {
        if (isAbsent(value)) expect(value.absent.length).toBeGreaterThan(0);
      }
    }
  });

  it("同一壳的两档同进同退：要么都有值、要么都 absent", () => {
    for (const [name, token] of Object.entries(COLOR_TOKENS)) {
      expect(isAbsent(token.values["mobile-dark"]), name).toBe(
        isAbsent(token.values["mobile-light"]),
      );
    }
  });

  // 两壳改名对齐（SIGLA-1577）后 mobile 槽就是全仓的槽：web 不许再留「将来再给」的空档
  it("mobile 有值的 token，web 两档也都有值", () => {
    for (const [name, token] of Object.entries(COLOR_TOKENS)) {
      if (isAbsent(token.values["mobile-dark"])) continue;
      expect(isAbsent(token.values["web-dark"]), name).toBe(false);
      expect(isAbsent(token.values["web-light"]), name).toBe(false);
    }
  });
});

describe("圆角三类（ADR-0203 决策 5）", () => {
  it.each([
    [28, 14],
    [31, 15.5],
    [50.33, 25.165],
  ])("capsule：高 %d → 圆角 %d（h/2）", (height, radius) => {
    expect(capsuleRadius(height)).toBe(radius);
  });

  it("concentric：内 = 外 − 内边距，不出负数", () => {
    expect(concentricRadius(15.5, 2)).toBe(13.5);
    expect(concentricRadius(4, 6)).toBe(0);
  });
});

describe("mobile 按钮档位 = iOS controlSize 实测（FINDINGS §7）", () => {
  it("small 28 / regular 34.33 / large 50.33", () => {
    expect(CONTROL_HEIGHTS.mobile).toEqual({ small: 28, regular: 34.33, large: 50.33 });
  });
});
