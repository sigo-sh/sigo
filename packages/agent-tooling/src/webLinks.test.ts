import { describe, expect, it } from "vitest";

import { extractWebUrls, isWebUrl, normalizeWebUrl, webDomainOf } from "./webLinks";

describe("webLinks", () => {
  it("只认 http(s) 绝对 URL", () => {
    expect(isWebUrl("https://example.com/a")).toBe(true);
    expect(isWebUrl("http://example.com")).toBe(true);
    for (const raw of [
      "javascript:alert(1)",
      "data:text/html,hi",
      "ftp://example.com",
      "/relative",
      "https://",
      "https://exa mple.com",
      "file:///etc/passwd",
    ]) {
      expect(isWebUrl(raw)).toBe(false);
    }
  });

  it("规范形：大小写 / 默认端口 / fragment / 末尾斜杠不计，查询串保留", () => {
    expect(normalizeWebUrl("HTTPS://Example.COM:443/News/?id=1#top")).toBe(
      "https://example.com/News?id=1",
    );
    expect(normalizeWebUrl("https://example.com")).toBe("https://example.com/");
    expect(normalizeWebUrl("https://example.com/")).toBe("https://example.com/");
    expect(normalizeWebUrl("http://example.com:8080/a")).toBe("http://example.com:8080/a");
    expect(normalizeWebUrl("https://user:pw@example.com/a")).toBe("https://example.com/a");
    expect(normalizeWebUrl("https://example.com/a?x=1")).not.toBe(
      normalizeWebUrl("https://example.com/a?x=2"),
    );
    expect(normalizeWebUrl("javascript:alert(1)")).toBeNull();
  });

  it("展示域名去 www 与端口", () => {
    expect(webDomainOf("https://www.CoinDesk.com:8443/x")).toBe("coindesk.com");
    expect(webDomainOf("not a url")).toBeNull();
  });

  it("从文本里切出链接：句读、括号、markdown 语法都是边界", () => {
    const text =
      "See https://a.com/x. Also (https://b.com/y), [doc](https://c.com/z) and ![](https://evil/?x)，还有 https://d.com/中文。";
    expect(extractWebUrls(text).map((match) => match.url)).toEqual([
      "https://a.com/x",
      "https://b.com/y",
      "https://c.com/z",
      "https://evil/?x",
      "https://d.com/中文",
    ]);
    expect(
      extractWebUrls("wiki https://en.wikipedia.org/wiki/Foo_(bar) and (https://x.com/a_(b)).").map(
        (match) => match.url,
      ),
    ).toEqual(["https://en.wikipedia.org/wiki/Foo_(bar)", "https://x.com/a_(b)"]);
    const [first] = extractWebUrls(text);
    expect(text.slice(first!.index, first!.index + first!.url.length)).toBe(first!.url);
  });
});
