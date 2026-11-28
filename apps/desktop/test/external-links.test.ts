import { describe, expect, test } from "vitest";

import { externalLinkTarget } from "../src/external-links.ts";

// 终端里点链接（⌘ / Ctrl + 点击，SIGO-148）：渲染进程的 window.open 一律拒绝开新窗口，
// 只有网页与邮件链接交给系统浏览器。终端输出不可信，主进程自己再校验一次协议。

describe("externalLinkTarget", () => {
  test.each([
    ["https://sigo.example/doc", "https://sigo.example/doc"],
    ["http://localhost:3000/a?b=1", "http://localhost:3000/a?b=1"],
    ["mailto:dev@sigo.example", "mailto:dev@sigo.example"],
  ])("%s 交给系统浏览器", (url, expected) => {
    expect(externalLinkTarget(url)).toBe(expected);
  });

  test.each([
    "javascript:alert(1)",
    "file:///etc/passwd",
    "sigo-local://workbench/",
    "ssh://host",
    "not a url",
    "",
  ])("%s 不打开", (url) => {
    expect(externalLinkTarget(url)).toBeUndefined();
  });
});
