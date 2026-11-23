import { describe, expect, it } from "vitest";

import { dmEntitiesForBody, dmLinkEntitiesOf } from "./dmEntities";
import { dmLinkHostOf } from "./dmLinks";

describe("dmLinkEntitiesOf", () => {
  it("认出 http(s) 外链，尾随标点留给句子", () => {
    expect(dmLinkEntitiesOf("see https://example.com/a?b=1 now")).toEqual([
      { kind: "link", start: 4, end: 29, href: "https://example.com/a?b=1" },
    ]);
    expect(dmLinkEntitiesOf("open https://example.com/x.")).toEqual([
      { kind: "link", start: 5, end: 26, href: "https://example.com/x" },
    ]);
  });

  it("非 http(s) 不认；没有外链 → 空", () => {
    expect(dmLinkEntitiesOf("javascript:alert(1) ftp://example.com")).toEqual([]);
    expect(dmLinkEntitiesOf("gm")).toEqual([]);
  });

  it("外链与客户端 entity 合并后按区间去重叠", () => {
    const body = "@bob https://x.io/a $BTC";
    const entities = dmEntitiesForBody(body, [
      { kind: "mention", start: 0, end: 4, target: { kind: "user", id: "bob" } },
      { kind: "cashtag", start: 20, end: 24, symbol: "BTC" },
    ]);
    expect(entities.map((entity) => entity.kind)).toEqual(["mention", "link", "cashtag"]);
  });
});

describe("dmLinkHostOf", () => {
  it("取真实主机（含端口），userinfo 取 @ 之后", () => {
    expect(dmLinkHostOf("https://x.io/a")).toBe("x.io");
    expect(dmLinkHostOf("https://evil.com@real.com:8443/x")).toBe("real.com:8443");
    expect(dmLinkHostOf("javascript:alert(1)")).toBeNull();
  });
});
