import { expect, it, vi } from "vitest";

import { createUserApi } from "./userApi";

const ORIGIN = "https://api.testnet.sigla.pro";
const TOKEN = "A".repeat(43);

it.each([
  ["getFollowing", "GET", false],
  ["followUser", "PUT", true],
  ["unfollowUser", "DELETE", false],
] as const)("%s 使用会话所属环境、鉴权头和无 body 契约", async (method, verb, following) => {
  const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
    const request = new Request(input);
    expect(request.url).toBe(`${ORIGIN}/api/user/v1/me/following/user-b`);
    expect(request.method).toBe(verb);
    expect(request.headers.get("Authorization")).toBe(`Bearer ${TOKEN}`);
    expect(await request.text()).toBe("");
    return new Response(
      JSON.stringify({ userId: "user-b", isFollowing: following, secret: TOKEN }),
    );
  });
  const api = createUserApi({ fetch }).forOrigin(ORIGIN);
  await expect(api[method](TOKEN, "user-b")).resolves.toEqual({
    userId: "user-b",
    isFollowing: following,
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it.each([
  { userId: "other", isFollowing: true },
  { userId: "user-b", isFollowing: "false" },
  { userId: "user-b" },
  null,
])("拒绝错误目标或畸形关注响应 %j", async (body) => {
  const api = createUserApi({ fetch: async () => new Response(JSON.stringify(body)) }).forOrigin(
    ORIGIN,
  );
  await expect(api.getFollowing(TOKEN, "user-b")).rejects.toMatchObject({ kind: "malformed" });
});

it.each([401, 429, 503])("关注错误 %s 保留真实失败语义且不自动重试", async (status) => {
  const fetch = vi.fn(async () => new Response("{}", { status }));
  const api = createUserApi({ fetch }).forOrigin(ORIGIN);
  await expect(api.followUser(TOKEN, "user-b")).rejects.toMatchObject({ status });
  expect(fetch).toHaveBeenCalledTimes(1);
});
