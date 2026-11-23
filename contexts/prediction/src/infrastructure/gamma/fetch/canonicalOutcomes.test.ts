/**
 * `annotateCanonicalOutcomes` 的取数侧契约（SIGLA-564）：什么时候打那一发英文基线、打成什么样、
 * 挂了怎么降级。
 *
 * 「贴完之后领域态对不对」不在这里量——那是 `localeFallbackContract.test.ts` 用实测录制钉的。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { GammaEventDto } from "../map/gammaDto";
import { annotateCanonicalOutcomes } from "./canonicalOutcomes";

/** 造一条 event：`markets` 逐条给 `[conditionId, outcomes]`。 */
function event(id: string, markets: readonly (readonly [string, string])[]): GammaEventDto {
  return {
    id,
    slug: `slug-${id}`,
    markets: markets.map(([conditionId, outcomes], index) => ({
      id: `${id}-${index}`,
      conditionId,
      outcomes,
      clobTokenIds: JSON.stringify([`${conditionId}-a`, `${conditionId}-b`]),
      outcomePrices: '["0.6", "0.4"]',
    })),
  };
}

/** 上游替身：记录 URL，按请求 id 回英文基线。`fail` 时整发抛（量降级路径）。 */
function stubUpstream(
  baseline: readonly GammaEventDto[],
  { fail = false }: { fail?: boolean } = {},
): string[] {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request | string) => {
      const url = typeof input === "string" ? input : input.url;
      urls.push(url);
      if (fail) return Promise.resolve(new Response("boom", { status: 500 }));
      const ids = new Set(new URL(url).searchParams.getAll("id"));
      return Promise.resolve(
        new Response(JSON.stringify(baseline.filter((e) => ids.has(e.id))), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
  return urls;
}

/** 取第 `m` 条 market 的 `canonicalOutcomes`（没贴 = undefined）。 */
function annotationOf(dto: GammaEventDto, m = 0): string | null | undefined {
  return dto.markets?.[m]?.canonicalOutcomes;
}

afterEach(() => vi.unstubAllGlobals());

describe("annotateCanonicalOutcomes —— 英文基线 join 的取数契约", () => {
  it("英文请求（无 locale / `en`）一发不打：`outcomes` 自己就是基线", async () => {
    const urls = stubUpstream([]);
    const rows = [event("1", [["c1", '["是", "否"]']])];

    expect(await annotateCanonicalOutcomes(rows, undefined)).toBe(rows);
    expect(await annotateCanonicalOutcomes(rows, "en")).toBe(rows);
    expect(urls).toEqual([]);
  });

  it("两侧已经认得出 canonical side（未被译）⇒ 免掉那一发上游", async () => {
    const urls = stubUpstream([]);
    const rows = [
      event("1", [
        ["c1", '["Yes", "No"]'],
        ["c2", '["Over", "Under"]'],
      ]),
    ];

    expect(await annotateCanonicalOutcomes(rows, "th")).toBe(rows);
    expect(urls).toEqual([]);
  });

  it("认不出就补一发**不带 locale**的 `/events?id=`，并按 `clobTokenId` 贴回去", async () => {
    const urls = stubUpstream([
      event("1", [
        ["c1", '["Yes", "No"]'],
        ["c2", '["Up", "Down"]'],
      ]),
    ]);
    const [annotated] = await annotateCanonicalOutcomes(
      [
        event("1", [
          ["c1", '["是", "否"]'],
          ["c2", '["涨", "跌"]'],
        ]),
      ],
      "zh",
    );

    expect(urls).toHaveLength(1);
    const url = new URL(urls[0]!);
    expect(url.pathname.endsWith("/events")).toBe(true);
    expect(url.searchParams.getAll("id")).toEqual(["1"]);
    expect(url.searchParams.has("locale")).toBe(false);
    // 🔴 `limit` 必须显式给：不给的话 `/events` 只回 20 条，少回的那些**没有红灯**。
    expect(url.searchParams.get("limit")).toBe("1");

    expect(annotationOf(annotated!, 0)).toBe('["Yes","No"]');
    expect(annotationOf(annotated!, 1)).toBe('["Up","Down"]');
    // 展示标签一个字不动。
    expect(annotated!.markets?.[0]?.outcomes).toBe('["是", "否"]');
  });

  it("基线与本地化串逐字相同 ⇒ 不贴（线上不白烧这份字节）", async () => {
    stubUpstream([event("1", [["c1", '["Aston Villa", "Arsenal"]']])]);
    const [annotated] = await annotateCanonicalOutcomes(
      [event("1", [["c1", '["Aston Villa", "Arsenal"]']])],
      "zh",
    );

    expect(annotationOf(annotated!)).toBeUndefined();
  });

  it("🔴 基线那一发挂了 ⇒ 原样返回、不抛（整面 502 比少画几张卡糟得多）", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const urls = stubUpstream([], { fail: true });
    const rows = [event("1", [["c1", '["是", "否"]']])];

    expect(await annotateCanonicalOutcomes(rows, "zh")).toBe(rows);
    expect(urls.length).toBeGreaterThan(0);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("超过单页硬顶就切批并发（`/events` 单页顶 100）", async () => {
    const baseline = Array.from({ length: 150 }, (_, i) =>
      event(String(i), [[`c${i}`, '["Yes", "No"]']]),
    );
    const urls = stubUpstream(baseline);
    const annotated = await annotateCanonicalOutcomes(
      Array.from({ length: 150 }, (_, i) => event(String(i), [[`c${i}`, '["是", "否"]']])),
      "zh",
    );

    expect(urls).toHaveLength(2);
    expect(urls.map((u) => new URL(u).searchParams.getAll("id").length)).toEqual([100, 50]);
    // 两批都贴上了（切批只是传输形态，结果集必须完整）。
    expect(annotated.every((e) => annotationOf(e) === '["Yes","No"]')).toBe(true);
  });

  it("🔴 一批挂了只丢那一批：其余批取回的基线照贴（不是全有全无）", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // 第一批（前 100 条）挂，第二批正常。
    let call = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: Request | string) => {
        const url = typeof input === "string" ? input : input.url;
        call += 1;
        // ky 默认会重试幂等 GET ⇒ 认「这一发要的 id 里有没有 0 号」，不认调用序。
        const ids = new URL(url).searchParams.getAll("id");
        if (ids.includes("0")) return Promise.resolve(new Response("boom", { status: 500 }));
        return Promise.resolve(
          new Response(JSON.stringify(ids.map((id) => event(id, [[`c${id}`, '["Yes", "No"]']]))), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }),
    );

    const annotated = await annotateCanonicalOutcomes(
      Array.from({ length: 150 }, (_, i) => event(String(i), [[`c${i}`, '["是", "否"]']])),
      "zh",
    );

    expect(call).toBeGreaterThan(0);
    expect(warn).toHaveBeenCalled();
    // 前 100 条没贴（那一批挂了），后 50 条照贴。
    expect(annotationOf(annotated[0]!)).toBeUndefined();
    expect(annotationOf(annotated[99]!)).toBeUndefined();
    expect(annotationOf(annotated[100]!)).toBe('["Yes","No"]');
    expect(annotationOf(annotated[149]!)).toBe('["Yes","No"]');
    warn.mockRestore();
  });

  it("🔴 有一侧在基线里查不到 ⇒ 整条 market 不贴（宁可少画也不猜半边）", async () => {
    // 基线只给一侧的 token（另一侧缺）。
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(
            JSON.stringify([
              {
                id: "1",
                slug: "slug-1",
                markets: [
                  {
                    id: "1-0",
                    conditionId: "c1",
                    outcomes: '["Yes"]',
                    clobTokenIds: '["c1-a"]',
                  },
                ],
              },
            ]),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        ),
      ),
    );
    const [annotated] = await annotateCanonicalOutcomes(
      [event("1", [["c1", '["是", "否"]']])],
      "zh",
    );

    expect(annotationOf(annotated!)).toBeUndefined();
  });

  it("🔴 基线两侧顺序与本地化那份相反：仍按 `clobTokenId` 逐侧对上（零跨响应 index 假设）", async () => {
    // 同一条 market，英文基线把两侧的顺序倒过来发。按 market 对齐（拿基线的 `outcomes` 原串直接贴）
    // 会把 Yes 贴到 No 那个 token 上 ⇒ 静默买反侧；按 token id 对齐则逐侧对得上。
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(
            JSON.stringify([
              {
                id: "1",
                slug: "slug-1",
                markets: [
                  {
                    id: "1-0",
                    conditionId: "c1",
                    outcomes: '["No", "Yes"]',
                    clobTokenIds: '["c1-b", "c1-a"]',
                  },
                ],
              },
            ]),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        ),
      ),
    );
    const [annotated] = await annotateCanonicalOutcomes(
      [event("1", [["c1", '["是", "否"]']])],
      "zh",
    );

    // 本地化那份的 token 序是 `[c1-a, c1-b]` ⇒ 贴回去必须是 `["Yes","No"]`，不是基线原串 `["No","Yes"]`。
    expect(annotationOf(annotated!)).toBe('["Yes","No"]');
  });
});
