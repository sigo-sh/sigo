/**
 * gammaStub —— prediction 读聚合面的测试用 Gamma 替身（**按端点各自的形状**回空数据）。
 *
 * 三个上游端点形状互不相同（ADR-0084 D1/D2）：`/events` 回裸数组、`/events/keyset` 回
 * `{events, next_cursor}`、`/events/pagination` 回 `{data, pagination:{totalResults}}`。
 * 回错形状 = 上游 ACL 抛 → 路由 502，**而那与「上游没有数据」是两件事**（一处形状写错会让守卫测试
 * 全线红成 502，看起来像路由坏了）。∴ 这个替身住一处，两个测试文件共用——加第四个端点时只改这里。
 */

/** 某个 gamma 端点的**空**响应体（形状按 pathname 分派）。 */
export function emptyGammaBody(url: string): string {
  const { pathname } = new URL(url);
  if (pathname === "/events/pagination") {
    return JSON.stringify({ data: [], pagination: { hasMore: false, totalResults: 0 } });
  }
  if (pathname === "/public-search") {
    return JSON.stringify({ events: [], pagination: { hasMore: false, totalResults: 0 } });
  }
  if (pathname === "/events/keyset") return JSON.stringify({ events: [], next_cursor: null });
  return "[]";
}

/** `fetch` 替身：任意 gamma 请求回该端点形状的空数据。 */
export function emptyGammaResponse(input: Request | string): Promise<Response> {
  const url = typeof input === "string" ? input : input.url;
  return Promise.resolve(
    new Response(emptyGammaBody(url), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  );
}
