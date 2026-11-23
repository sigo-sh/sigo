import { describe, expect, it } from "vitest";

import { sanitizeExternalLink } from "../index";

describe("sanitizeExternalLink —— 外部链接白名单", () => {
  it.each([["https://x.com/Hypurr"], ["http://example.com"], ["https://usdt0.to/"]])(
    "放行 %s",
    (url) => {
      expect(sanitizeExternalLink(url)).toBe(url);
    },
  );

  it.each([
    [undefined],
    [""],
    ["javascript:alert(1)"],
    ["ftp://example.com"],
    ["not a url"],
    ["https://"],
  ])("丢弃 %s", (url) => {
    expect(sanitizeExternalLink(url)).toBeUndefined();
  });
});
