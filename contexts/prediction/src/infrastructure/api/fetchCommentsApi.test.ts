/**
 * fetchCommentsApi —— **URL 参名/参值**这一道没人守的缝。
 *
 * 🔴 端点那五道白名单在 `commentsRoute.test.ts` 里各有自己的 400 反证，hook 那侧又把整个本模块
 * mock 掉 ⇒ **参名拼错在两侧都是绿的**，只在生产上变成 400（壳读成「取数失败」）。这条用例是它唯一的红灯。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiConfig } from "@sigla/shared-kernel";

import { fetchCommentsApi } from "./fetchCommentsApi";

// jsdom 里相对 URL 构造 `Request` 直接 `ERR_INVALID_URL`（见 `fetchFacetSurfaceApi.integration.test.ts` 文件头）
// ⇒ 注入一个 API origin，让断言看的是**路径与 query**。
const api = new ApiConfig("https://api.test");

const EMPTY = { comments: [], rootCount: 0, hasMore: false };

/** stub fetch 回 `body`，记录被打的 URL。 */
function stubFetch(body: unknown): string[] {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request | string) => {
      urls.push(typeof input === "string" ? input : input.url);
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
  return urls;
}

afterEach(() => vi.unstubAllGlobals());

/** 打一发并把 URL 拆成 `{path, params}`。 */
async function requestedUrl(params: Parameters<typeof fetchCommentsApi>[1]) {
  const urls = stubFetch(EMPTY);
  await fetchCommentsApi(api, params);
  const url = new URL(urls[0]!);
  return { path: url.pathname, params: Object.fromEntries(url.searchParams) };
}

describe("fetchCommentsApi", () => {
  it("五个参名/参值逐字对上端点的白名单（拼错 = 生产 400、两侧测试全绿）", async () => {
    const { path, params } = await requestedUrl({
      stream: { kind: "series", id: "10684" },
      sort: "most-liked",
      audience: "holders",
      offset: 12,
    });
    expect(path).toBe("/api/prediction/v1/comments");
    expect(params).toEqual({
      stream: "series",
      id: "10684",
      sort: "most-liked",
      audience: "holders",
      offset: "12",
    });
  });

  it("🔴 不发 `limit`：页大小是产品常量、端点根本不认（多发一维就把共享缓存切碎）", async () => {
    const { params } = await requestedUrl({
      stream: { kind: "event", id: "45915" },
      sort: "newest",
      audience: "all",
      offset: 0,
    });
    expect(params).not.toHaveProperty("limit");
    expect(params["stream"]).toBe("event");
  });

  it("线格式 → 领域实体（`likeCount` 原样收、`positionSize` 在 ACL 边界 ÷1e6）", async () => {
    stubFetch({
      comments: [
        {
          id: "1",
          createdAt: "2026-08-05T00:00:00Z",
          likeCount: 3,
          body: "gm",
          profile: { positions: [{ tokenId: "77", positionSize: "126000000" }] },
        },
      ],
      rootCount: 1,
      hasMore: true,
    });
    const page = await fetchCommentsApi(api, {
      stream: { kind: "event", id: "1" },
      sort: "newest",
      audience: "all",
      offset: 0,
    });
    expect(page.hasMore).toBe(true);
    expect(page.rootCount).toBe(1);
    expect(page.comments[0]!.likeCount).toBe(3);
    expect(page.comments[0]!.positions[0]!.shares.toString()).toBe("126");
  });
});
