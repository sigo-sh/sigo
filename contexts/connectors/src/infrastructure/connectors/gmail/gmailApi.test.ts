import { describe, expect, it } from "vitest";

import { ConnectorHttp, TokenBucket } from "../../../application/connectors/connectorHttp";
import { DEFAULT_CONNECTOR_RATE_LIMIT } from "../../../domain/connectors/connectorConfig";
import { GMAIL_SEARCH_MAX } from "../../../domain/connectors/gmail/gmailTools";
import { addressesOf, dkimPassDomainsOf, rawMessageOf, searchThreads } from "./gmailApi";

function decode(raw: string): string {
  const binary = atob(raw.replaceAll("-", "+").replaceAll("_", "/"));
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

describe("addressesOf", () => {
  it("取尖括号里的地址、引号里的逗号不拆、显示名里像邮箱的串不当地址", () => {
    expect(
      addressesOf(
        '"Desk, Ops" <ops@desk.example>, Alice <ALICE@x.io>, bob@y.io, "evil@a.io" <real@b.io>',
      ),
    ).toEqual(["ops@desk.example", "alice@x.io", "bob@y.io", "real@b.io"]);
  });

  it("不合邮箱格式的段丢掉；空值回空", () => {
    expect(addressesOf("undisclosed-recipients:;")).toEqual([]);
    expect(addressesOf(undefined)).toEqual([]);
  });
});

describe("rawMessageOf", () => {
  it("纯文本 + base64 正文；非 ASCII 主题按 RFC 2047 编码；不写 From；换行不能注入头", () => {
    const text = decode(
      rawMessageOf({
        to: ["a@x.io"],
        cc: [],
        bcc: ["b@x.io"],
        subject: "Hedge — 对冲\r\nBcc: evil@x.io",
        body: "Line 1\nLine 2",
      }),
    );
    const [head = "", body = ""] = text.split("\r\n\r\n");
    expect(head.split("\r\n")).toEqual([
      "To: a@x.io",
      "Bcc: b@x.io",
      expect.stringMatching(/^Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/),
      "MIME-Version: 1.0",
      'Content-Type: text/plain; charset="UTF-8"',
      "Content-Transfer-Encoding: base64",
    ]);
    expect(
      new TextDecoder().decode(
        Uint8Array.from(atob(body.replace(/\s+/g, "")), (c) => c.charCodeAt(0)),
      ),
    ).toBe("Line 1\nLine 2");
  });
});

describe("dkimPassDomainsOf", () => {
  it("只取 dkim=pass 的签名域：header.d 优先，否则 header.i 的域；失败的签名不算", () => {
    expect(
      dkimPassDomainsOf(
        "mx.google.com; dkim=pass header.i=@Binance.com header.s=s1 header.b=abc; dkim=pass header.d=amazonses.com header.i=@amazonses.com; dkim=fail header.i=@evil.example; spf=pass smtp.mailfrom=binance.com",
      ),
    ).toEqual(["binance.com", "amazonses.com"]);
    expect(dkimPassDomainsOf("mx.google.com; dkim=neutral (no signatures); spf=none")).toEqual([]);
    expect(dkimPassDomainsOf(undefined)).toEqual([]);
  });
});

describe("searchThreads", () => {
  function gmail(threadCount: number) {
    let sent = 0;
    const http = new ConnectorHttp({
      policy: { allowHosts: ["gmail.googleapis.com"] },
      fetch: async (input) => {
        sent += 1;
        const url = new URL(String(input));
        if (url.pathname.endsWith("/threads")) {
          return Response.json({
            threads: Array.from({ length: threadCount }, (_, index) => ({ id: `t${index}` })),
          });
        }
        return Response.json({ id: url.pathname.split("/").at(-1), messages: [] });
      },
      credentials: {
        current: async () => ({ token: "token", generation: 1 }),
        refreshAfter: async (rejected) => rejected,
        revoked: () => {},
      },
      rateLimiter: new TokenBucket({ ...DEFAULT_CONNECTOR_RATE_LIMIT, now: () => 0 }),
    });
    return { api: { http, gmailBaseUrl: "https://gmail.googleapis.com" }, sent: () => sent };
  }

  it("上限条数的一次搜索放得进缺省令牌桶（1 + max ≤ burst）", async () => {
    const { api, sent } = gmail(GMAIL_SEARCH_MAX);
    const found = await searchThreads(api, { query: "", max: GMAIL_SEARCH_MAX });
    expect(found.threads).toHaveLength(GMAIL_SEARCH_MAX);
    expect(sent()).toBe(1 + GMAIL_SEARCH_MAX);
  });

  it("桶里不够扇出 → 整次拒，扇出一个都不发、令牌不白花", async () => {
    const { api, sent } = gmail(GMAIL_SEARCH_MAX);
    await searchThreads(api, { query: "", max: GMAIL_SEARCH_MAX });
    await expect(searchThreads(api, { query: "", max: GMAIL_SEARCH_MAX })).rejects.toMatchObject({
      code: "connector_rate_limited",
    });
    // 第二次只发出了 list：剩下的令牌仍够一次小搜索
    expect(sent()).toBe(1 + GMAIL_SEARCH_MAX + 1);
    const small = DEFAULT_CONNECTOR_RATE_LIMIT.burst - (1 + GMAIL_SEARCH_MAX) - 1 - 1;
    await expect(searchThreads(api, { query: "", max: small })).resolves.toBeDefined();
  });
});
