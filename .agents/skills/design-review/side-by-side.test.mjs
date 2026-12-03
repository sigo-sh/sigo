import { describe, expect, it } from "vitest";

import { comparisonHtml, parseArgs } from "./side-by-side.mjs";

describe("side-by-side 参数", () => {
  it("实现截图给文件时只要三个必填项，默认 dpr 2、深色", () => {
    expect(parseArgs(["--impl", "a.png", "--board", "b.png", "--out", "c.png"])).toMatchObject({
      impl: "a.png",
      board: "b.png",
      out: "c.png",
      dpr: 2,
      theme: "dark",
      implIsUrl: false,
    });
  });

  it("实现给 URL 时必须带画板尺寸", () => {
    expect(() =>
      parseArgs(["--impl", "http://127.0.0.1:5173/", "--board", "b.png", "--out", "c.png"]),
    ).toThrow("--size");
    expect(
      parseArgs([
        "--impl",
        "http://127.0.0.1:5173/",
        "--board",
        "b.png",
        "--out",
        "c.png",
        "--size",
        "1440x900",
        "--theme",
        "light",
      ]),
    ).toMatchObject({ implIsUrl: true, size: { width: 1440, height: 900 }, theme: "light" });
  });

  it("组件级对照给 --selector 时可以不给尺寸，视口默认 1024x768", () => {
    expect(
      parseArgs([
        "--impl",
        "http://127.0.0.1:5173/gallery.html?entry=pane-card",
        "--board",
        "b.png",
        "--out",
        "c.png",
        "--selector",
        "[data-slot=pane-card]",
      ]),
    ).toMatchObject({ selector: "[data-slot=pane-card]", size: { width: 1024, height: 768 } });
    expect(() =>
      parseArgs(["--impl", "a.png", "--board", "b.png", "--out", "c.png", "--selector", "x"]),
    ).toThrow("--selector 只在");
  });

  it("拒绝未知参数、缺值和非法取值", () => {
    expect(() =>
      parseArgs(["--impl", "a.png", "--board", "b.png", "--out", "c.png", "--diff", "1"]),
    ).toThrow("未知参数 --diff");
    expect(() => parseArgs(["--impl", "--board", "b.png", "--out", "c.png"])).toThrow(
      "--impl 缺少取值",
    );
    expect(() => parseArgs(["--impl", "a.png", "--board", "b.png", "--out", "c.jpg"])).toThrow(
      ".png",
    );
    expect(() =>
      parseArgs(["--impl", "a.png", "--board", "b.png", "--out", "c.png", "--theme", "sepia"]),
    ).toThrow("dark 或 light");
  });
});

describe("side-by-side 对照页", () => {
  it("两栏都有图时各放一张并带尺寸占位", () => {
    const html = comparisonHtml({
      title: "PaneCard status=attention · dark",
      impl: { name: "impl.png", src: "data:image/png;base64,AA" },
      board: { name: "board.png", src: "data:image/png;base64,BB" },
    });
    expect(html.match(/<img /g)).toHaveLength(2);
    expect(html).toContain("PaneCard status=attention · dark");
  });

  it("画板 PNG 缺失时右栏提示先渲染，不放图", () => {
    const html = comparisonHtml({
      title: "<x>",
      impl: { name: "impl.png", src: "data:image/png;base64,AA" },
      board: undefined,
    });
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(html).toContain("pnpm design:render");
    expect(html).toContain("&lt;x&gt;");
  });
});
