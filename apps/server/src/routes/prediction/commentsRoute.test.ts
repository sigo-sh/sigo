// @vitest-environment node
/**
 * `GET /api/prediction/v1/comments` —— 评论流端点（ADR-0088 · PRD R-B1~R-B10 的 T4/T5）。
 *
 * 盯三件事：**五道白名单在放行之前**（任一不过 → 400 且上游零调用）、上游参数映射（我们的封闭枚举 →
 * gamma 那四个旋钮）、以及 `likeCount` 去重与 `hasMore` 的判据。**聚合投影本身没有**——这条路径除了
 * 裁字段与去重就没别的逻辑，全部经 `app.request()` 打整个 app。
 *
 * 🔴 期望值一律由**导出的 `shapeCommentDto`** 算出，不手写对象：手写一份就绕开了 `CommentWireGate`，
 * 上游加字段时夹具静默漏发而测试照样绿（Hot topics 票 01 的教训）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { shapeCommentDto } from "@sigla/prediction/server";

import { createServerApp } from "../../app";

const ORIGIN = "https://sigla.pro";
const NOW = 1_752_800_000_000;
/** 本文件独占 IP：与其余测试文件共用一个就会互相吃掉限流配额（60/窗）。 */
const IP = "21.21.21.21";
/** 合法四参（各条用例只覆盖自己要改的那一个）。 */
const VALID_QUERY = "?stream=series&id=10684&sort=newest&audience=all";

/** 上游 `/comments` 的一行（`shapeCommentDto` 的入参形状 = `GammaCommentDto`）。 */
type UpstreamComment = Parameters<typeof shapeCommentDto>[0];

/** 一条上游 HEART reaction（去重认的是 `profile.proxyWallet`）。 */
function heart(
  proxyWallet: string,
  reactionType = "HEART",
): NonNullable<UpstreamComment["reactions"]>[number] {
  return { id: `r-${proxyWallet}-${reactionType}`, reactionType, profile: { proxyWallet } };
}

/** 上游一行评论（默认是根；`parentCommentID` 非 null 即回复）。 */
function upstreamComment(id: string, overrides: Partial<UpstreamComment> = {}): UpstreamComment {
  return {
    id,
    createdAt: "2026-08-04T10:00:00.123456Z",
    body: `body ${id}`,
    parentCommentID: null,
    parentEntityType: "Series",
    parentEntityID: 10684,
    userAddress: "0xEOA",
    replyAddress: null,
    updatedAt: "2026-08-04T10:00:00.123456Z",
    reactionCount: 3,
    reportCount: 0,
    media: null,
    reactions: [heart("0xaaa")],
    profile: {
      name: ".xeravio",
      pseudonym: "Secondary-Lilac",
      displayUsernamePublic: true,
      bio: "",
      proxyWallet: "0xproxy",
      baseAddress: "0xEOA",
      profileImage: "https://img/1.png",
      positions: [{ tokenId: "7305", positionSize: "126000000" }],
    },
    ...overrides,
  };
}

/**
 * stub gamma `/comments` 回这个 body；返回被打的 URL 列表（断言参数映射 / 上游零调用）。
 * body 收 `unknown` 是为了能喂**非数组信封**（上游哪天换形状 = 契约失败，不是「没有评论」）。
 */
function stubGammaBody(body: unknown, status = 200): string[] {
  const seen: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request | string) => {
      seen.push(typeof input === "string" ? input : input.url);
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
  return seen;
}

/** 上游回这批行（正常路径的入口，其余用例才用 `stubGammaBody` 造畸形）。 */
function stubGamma(rows: readonly UpstreamComment[]): string[] {
  return stubGammaBody(rows);
}

function commentsReq(query: string, init?: { method?: string; origin?: string | null }): Request {
  const headers = new Headers();
  if (init?.origin !== null) headers.set("Origin", init?.origin ?? ORIGIN);
  headers.set("CF-Connecting-IP", IP);
  return new Request(`${ORIGIN}/api/prediction/v1/comments${query}`, {
    method: init?.method ?? "GET",
    headers,
  });
}

function get(query: string, init?: { method?: string; origin?: string | null }): Promise<Response> {
  return Promise.resolve(
    createServerApp({ now: () => NOW }).request(commentsReq(query, init), undefined, {}),
  );
}

interface CommentsBody {
  comments: Record<string, unknown>[];
  rootCount: number;
  hasMore: boolean;
}

async function bodyOf(res: Response): Promise<CommentsBody> {
  return (await res.json()) as CommentsBody;
}

/** 上游那一发的 query 参（本端点恒一发）。 */
function upstreamQuery(seen: readonly string[]): URLSearchParams {
  expect(seen).toHaveLength(1);
  return new URL(seen[0]!).searchParams;
}

afterEach(() => vi.unstubAllGlobals());

describe("GET /api/prediction/v1/comments —— 守卫链与信封（R-B1/R-B4/R-B9）", () => {
  it("GET → 200 + `{comments, rootCount, hasMore}` 信封 + 边缘缓存头（60s，不小于 L1）", async () => {
    const rows = [upstreamComment("1"), upstreamComment("2", { parentCommentID: "1" })];
    stubGamma(rows);

    const res = await get(VALID_QUERY);
    expect(res.status).toBe(200);
    const cacheControl = res.headers.get("cache-control") ?? "";
    expect(cacheControl).toContain("max-age=60");
    expect(cacheControl).toContain("stale-while-revalidate=120");
    expect(cacheControl).not.toContain("s-maxage");

    const body = await bodyOf(res);
    // 🔴 期望值过导出的 shape 函数（别手写对象绕开 `CommentWireGate`）。
    expect(body.comments).toEqual(rows.map(shapeCommentDto));
    // 根与回复**混在一起的扁平数组**原样上线——折成 thread 是壳侧 domain 的活（不服务端预投影）。
    expect(body.comments).toHaveLength(2);
    expect(body.rootCount).toBe(1);
  });

  it("线格式裁掉体积炸弹与无消费方字段（R-B6）", async () => {
    stubGamma([upstreamComment("1")]);

    const [comment] = (await bodyOf(await get(VALID_QUERY))).comments;
    // 🔴 `reactions[]` 是读路进 BFF 的**全部理由**（145,980 B gzip 换 6 条）——绝不能重新上线。
    expect(comment).not.toHaveProperty("reactions");
    expect(comment).not.toHaveProperty("reactionCount");
    expect(comment).not.toHaveProperty("reportCount");
    expect(comment).not.toHaveProperty("updatedAt");
    expect(comment).not.toHaveProperty("userAddress");
    expect(comment).not.toHaveProperty("replyAddress");
    expect(comment).not.toHaveProperty("parentEntityType");
    expect(comment).not.toHaveProperty("parentEntityID");
    const profile = comment?.["profile"] as Record<string, unknown>;
    expect(profile).not.toHaveProperty("bio");
    expect(profile).not.toHaveProperty("baseAddress");
    // 留下的那批（展示名兜底链 + 持仓身份）照旧在。
    expect(profile["proxyWallet"]).toBe("0xproxy");
    expect(profile["positions"]).toEqual([{ tokenId: "7305", positionSize: "126000000" }]);
  });

  it("非 GET → 405", async () => {
    expect((await get(VALID_QUERY, { method: "POST" })).status).toBe(405);
  });

  it("不发 Origin（RN native fetch / curl）→ 200，不被来源判据误杀", async () => {
    stubGamma([]);
    expect((await get(VALID_QUERY, { origin: null })).status).toBe(200);
  });

  it('🔴 注册在 `/:key` 之前：不被 `isSurfaceKey("comments")` 判成 404', async () => {
    stubGamma([]);
    expect((await get(VALID_QUERY)).status).toBe(200);
  });

  it("空流 → 200 + 空数组（上游对不存在的实体也回 `200+[]`，两者结构上不可分）", async () => {
    stubGamma([]);
    const body = await bodyOf(await get(VALID_QUERY));
    expect(body).toEqual({ comments: [], rootCount: 0, hasMore: false });
  });
});

describe("GET /api/prediction/v1/comments —— 五道白名单（R-B3：任一不过 → 400 且上游零调用）", () => {
  const CASES: readonly { readonly name: string; readonly query: string }[] = [
    { name: "stream 非枚举", query: "?stream=Market&id=10684&sort=newest&audience=all" },
    { name: "id 非纯数字", query: "?stream=series&id=btc-up-or-down-5m&sort=newest&audience=all" },
    { name: "id 超 12 位", query: "?stream=series&id=1234567890123&sort=newest&audience=all" },
    // 前导零与 `7` 是同一个实体：放行两种写法只会把同一份数据拆成两个缓存条目。
    { name: "id 带前导零", query: "?stream=series&id=010684&sort=newest&audience=all" },
    { name: "sort 非枚举", query: "?stream=series&id=10684&sort=reactionCount&audience=all" },
    { name: "audience 非枚举", query: "?stream=series&id=10684&sort=newest&audience=whales" },
    { name: "offset 非数字", query: `${VALID_QUERY}&offset=-5` },
    { name: "offset 超上限", query: `${VALID_QUERY}&offset=501` },
    // `Number("0x10")` = 16：拿 `Number` 判形状会放行一批「看着像数字」的别的写法。
    { name: "offset 十六进制写法", query: `${VALID_QUERY}&offset=0x10` },
  ];

  it.each(CASES)("$name → 400，且**上游一次都没被调**", async ({ query }) => {
    // 🔴 「上游零调用」是这组用例的重点：上游对 `limit=-1` / `offset=-5` / `ascending=maybe` 一律
    // 静默回落 + 200 ⇒ 拼错没有红灯，校验只能在我们这层，且必须发生在放行**之前**。
    const seen = stubGamma([upstreamComment("1")]);
    const res = await get(query);
    expect(res.status).toBe(400);
    expect(seen).toEqual([]);
  });

  it("缺参（四个 query 全不传）→ 400，且上游零调用", async () => {
    const seen = stubGamma([upstreamComment("1")]);
    expect((await get("")).status).toBe(400);
    expect(seen).toEqual([]);
  });

  it("offset 缺省 = 0（合法），照常放行", async () => {
    const seen = stubGamma([]);
    expect((await get(VALID_QUERY)).status).toBe(200);
    expect(upstreamQuery(seen).get("offset")).toBe("0");
  });
});

describe("GET /api/prediction/v1/comments —— 上游参数映射（R-B5）", () => {
  it.each([
    { sort: "newest", order: "createdAt", ascending: "false" },
    { sort: "oldest", order: "createdAt", ascending: "true" },
    // 🔴 `most-liked` 等于上游默认档，**仍显式传参**（默认值是观测不是契约）。
    { sort: "most-liked", order: "reactionCount", ascending: "false" },
  ])("sort=$sort → order=$order & ascending=$ascending", async ({ sort, order, ascending }) => {
    const seen = stubGamma([]);
    expect((await get(`?stream=event&id=45915&sort=${sort}&audience=all`)).status).toBe(200);

    const q = upstreamQuery(seen);
    expect(new URL(seen[0]!).pathname).toBe("/comments");
    expect(q.get("order")).toBe(order);
    expect(q.get("ascending")).toBe(ascending);
  });

  it("stream/id/offset → `parent_entity_type`（大小写敏感）/ `parent_entity_id` / `offset`", async () => {
    const seen = stubGamma([]);
    expect((await get(`${VALID_QUERY}&offset=12`)).status).toBe(200);

    const q = upstreamQuery(seen);
    expect(q.get("parent_entity_type")).toBe("Series");
    expect(q.get("parent_entity_id")).toBe("10684");
    expect(q.get("offset")).toBe("12");
  });

  it("stream=event → `parent_entity_type=Event`", async () => {
    const seen = stubGamma([]);
    expect((await get("?stream=event&id=45915&sort=newest&audience=all")).status).toBe(200);
    expect(upstreamQuery(seen).get("parent_entity_type")).toBe("Event");
  });

  it("audience=holders → `holders_only=true`；`all` 档**不传**该参", async () => {
    const holders = stubGamma([]);
    expect((await get("?stream=series&id=10684&sort=newest&audience=holders")).status).toBe(200);
    expect(upstreamQuery(holders).get("holders_only")).toBe("true");

    vi.unstubAllGlobals();
    const all = stubGamma([]);
    expect((await get(VALID_QUERY)).status).toBe(200);
    expect(upstreamQuery(all).has("holders_only")).toBe(false);
  });

  it("`get_positions=true` **恒开**（`All comments` 档同样要持仓徽章）", async () => {
    const seen = stubGamma([]);
    expect((await get(VALID_QUERY)).status).toBe(200);
    expect(upstreamQuery(seen).get("get_positions")).toBe("true");
  });

  it("🔴 不认 `limit` 参：传了 400（契约门严格入参），上游恒 `limit=6`", async () => {
    const seen = stubGamma([]);
    expect((await get(`${VALID_QUERY}&limit=100`)).status).toBe(400);
    expect(seen).toHaveLength(0);
    expect((await get(VALID_QUERY)).status).toBe(200);
    expect(upstreamQuery(seen).get("limit")).toBe("6");
  });
});

describe("GET /api/prediction/v1/comments —— `hasMore` 数的是**根**（R-B4）", () => {
  /** n 条根 + 每条挂一条回复（∴ 数组长度 = 2n，恒 ≠ limit）。 */
  function rootsWithReplies(rootCount: number): UpstreamComment[] {
    return Array.from({ length: rootCount }, (_, i) => [
      upstreamComment(`root-${i}`),
      upstreamComment(`reply-${i}`, { parentCommentID: `root-${i}` }),
    ]).flat();
  }

  it("根数 = 6（= 页大小）而数组长度 12 → hasMore true", async () => {
    stubGamma(rootsWithReplies(6));
    const body = await bodyOf(await get(VALID_QUERY));
    expect(body.comments).toHaveLength(12);
    expect(body.rootCount).toBe(6);
    expect(body.hasMore).toBe(true);
  });

  it("🔴 根数 = 5 而数组长度 10（> 页大小）→ hasMore false（拿长度判会恒真）", async () => {
    stubGamma(rootsWithReplies(5));
    const body = await bodyOf(await get(VALID_QUERY));
    expect(body.comments).toHaveLength(10);
    expect(body.rootCount).toBe(5);
    expect(body.hasMore).toBe(false);
  });

  it("缺 `parentCommentID` 键的行也算根（上游偶有不下发）", async () => {
    const row = upstreamComment("1");
    const { parentCommentID: _dropped, ...withoutParent } = row;
    stubGamma([withoutParent as UpstreamComment]);
    expect((await bodyOf(await get(VALID_QUERY))).rootCount).toBe(1);
  });
});

describe("GET /api/prediction/v1/comments —— `likeCount` 去重（R-B7 / T5）", () => {
  it("同一 `proxyWallet` 多条 HEART 只计 1（刷赞行实测最坏 25 → 1）", async () => {
    stubGamma([
      upstreamComment("1", {
        reactionCount: 25,
        reactions: [heart("0xaaa"), heart("0xaaa"), heart("0xaaa"), heart("0xbbb")],
      }),
    ]);
    expect((await bodyOf(await get(VALID_QUERY))).comments[0]?.["likeCount"]).toBe(2);
  });

  it("非 HEART 不计（只认单一表情）", async () => {
    stubGamma([
      upstreamComment("1", {
        reactionCount: 3,
        reactions: [heart("0xaaa"), heart("0xbbb", "FIRE"), heart("0xccc", "")],
      }),
    ]);
    expect((await bodyOf(await get(VALID_QUERY))).comments[0]?.["likeCount"]).toBe(1);
  });

  it("🔴 `reactionCount` 为负（线上真见 `-1`）时印 0，绝不透传上游那个数", async () => {
    stubGamma([upstreamComment("1", { reactionCount: -1, reactions: [] })]);
    const [comment] = (await bodyOf(await get(VALID_QUERY))).comments;
    expect(comment?.["likeCount"]).toBe(0);
    expect(comment).not.toHaveProperty("reactionCount");
  });

  it("大小写不同的同一钱包只计 1（实测恒小写，仍按仓内 `sameAddress` 口径兜底）", async () => {
    stubGamma([upstreamComment("1", { reactions: [heart("0xAAA"), heart("0xaaa")] })]);
    expect((await bodyOf(await get(VALID_QUERY))).comments[0]?.["likeCount"]).toBe(1);
  });

  it("`reactions` 缺失 / 为 null → 0（不回落到 `reactionCount`）", async () => {
    stubGamma([upstreamComment("1", { reactionCount: 7, reactions: null })]);
    expect((await bodyOf(await get(VALID_QUERY))).comments[0]?.["likeCount"]).toBe(0);
  });
});

describe("GET /api/prediction/v1/comments —— 失败面（R-B10：禁 `?? []`）", () => {
  it("上游 5xx → **502**，不是 200 + 空列表", async () => {
    stubGammaBody({ error: "boom" }, 500);
    const res = await get(VALID_QUERY);
    expect(res.status).toBe(502);
  });

  it("上游非数组信封 → 502（契约漂移 ≠ 没有评论）", async () => {
    stubGammaBody({ comments: [] });
    expect((await get(VALID_QUERY)).status).toBe(502);
  });

  it("上游连不上 → 502", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("network down"))),
    );
    expect((await get(VALID_QUERY)).status).toBe(502);
  });
});
