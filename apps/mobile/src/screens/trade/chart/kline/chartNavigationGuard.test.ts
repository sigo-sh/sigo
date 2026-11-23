import { describe, expect, it } from "vitest";

import { isAllowedChartNavigation } from "./chartNavigationGuard";

describe("isAllowedChartNavigation", () => {
  it.each([
    "file:///var/mobile/Containers/chart/index.html",
    "FILE:///x/index.html",
    "about:blank",
    "data:text/html,<p>x</p>",
    "blob:file:///abc",
  ])("放行 %s", (url) => expect(isAllowedChartNavigation(url)).toBe(true));

  it.each([
    "https://evil.example/phish",
    "http://example.com",
    "javascript:alert(1)",
    "intent://x#Intent;end",
    "//evil.example",
    "",
  ])("拒绝 %s", (url) => expect(isAllowedChartNavigation(url)).toBe(false));
});
