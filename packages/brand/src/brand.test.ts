import { BASELINE_Y, BIG, SMALL, STROKE_UNIT, TIERS } from "./geometry";
import { markLayers } from "./layers";
import { lockupSvg, markSvg, solidSvg, tileSvg } from "./svg";

describe("Twin Candles 构成规则", () => {
  it("两根下影线末端落在同一条基线", () => {
    expect(BIG.y + BIG.h + BIG.bot).toBe(BASELINE_Y);
    expect(SMALL.y + SMALL.h + SMALL.bot).toBe(BASELINE_Y);
  });

  it("影线宽统一为一个笔画单位，主稿缝宽 = U / 2", () => {
    expect(BIG.ww).toBe(STROKE_UNIT);
    expect(SMALL.ww).toBe(STROKE_UNIT);
    expect(TIERS.L.gap).toBe(STROKE_UNIT / 2);
  });

  it("小尺寸档只做减法：去高光、加宽缝", () => {
    expect(TIERS.M.glint).toBe(false);
    expect(TIERS.S.glint).toBe(false);
    expect(TIERS.M.gap).toBeGreaterThan(TIERS.L.gap);
    expect(TIERS.S.gap).toBeGreaterThan(TIERS.M.gap);
  });
});

describe("图层", () => {
  it("挖空标不带眼睛高光", () => {
    expect(markLayers({ tier: "L", glint: false }).some((l) => l.tag === "circle")).toBe(false);
  });

  it("16px 档用专用的方块眼睛", () => {
    const eyes = markLayers({ tier: "S" }).filter(
      (l) => l.paint === "bg" && l.tag === "rect" && !("stroke" in l.attrs),
    );
    expect(eyes).toHaveLength(4);
  });
});

describe("SVG 出口", () => {
  it("只用黑白两色", () => {
    const svg = tileSvg({ tier: "L" }) + tileSvg({ tier: "S", tone: "light" });
    const colors = new Set(svg.match(/#[0-9a-f]{6}/gi));
    expect([...colors].sort()).toEqual(["#0b0b0c", "#f3f3ef"]);
  });

  it("挖空标与锁版随 currentColor 变色", () => {
    expect(markSvg()).toContain('fill="currentColor"');
    expect(lockupSvg()).toContain('fill="currentColor"');
  });

  it("3D 透明底版本没有底色方块", () => {
    expect(solidSvg({ background: "none" })).not.toContain('width="100" height="100" fill="url(');
    expect(solidSvg({ background: "tile" })).toContain('width="100" height="100" fill="url(');
  });
});
