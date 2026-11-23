import { describe, expect, it } from "vitest";

import { resolveSpotTokenLinks } from "./resolveSpotTokenLinks";

describe("resolveSpotTokenLinks —— 表优先于 tokenAnnotation 兜底", () => {
  it("表命中时忽略注解（即便注解也给出了不同的链接）", () => {
    expect(resolveSpotTokenLinks("PURR", { x: "https://x.com/someone-else" })).toEqual({
      x: "https://x.com/Hypurr",
    });
  });

  it("表未命中时回落注解", () => {
    const annotationLinks = { website: "https://example.com" };
    expect(resolveSpotTokenLinks("HYPE", annotationLinks)).toBe(annotationLinks);
  });

  it("两源都无 → undefined", () => {
    expect(resolveSpotTokenLinks("HYPE", undefined)).toBeUndefined();
  });
});
