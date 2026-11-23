import { expect, it, vi } from "vitest";

import { createUserApi } from "./userApi";

const ORIGIN = "https://api.testnet.sigla.pro";
const TOKEN = "A".repeat(43);

it.each([
  ["getBlock", "GET", false],
  ["blockUser", "PUT", true],
  ["unblockUser", "DELETE", false],
] as const)("%s 使用会话所属环境、鉴权头和无 body 契约", async (method, verb, blocked) => {
  const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
    const request = new Request(input);
    expect(request.url).toBe(`${ORIGIN}/api/user/v1/me/blocks/user-b`);
    expect(request.method).toBe(verb);
    expect(request.headers.get("Authorization")).toBe(`Bearer ${TOKEN}`);
    expect(await request.text()).toBe("");
    return new Response(JSON.stringify({ userId: "user-b", isBlocked: blocked, secret: TOKEN }));
  });
  const api = createUserApi({ fetch }).forOrigin(ORIGIN);
  await expect(api[method](TOKEN, "user-b")).resolves.toEqual({
    userId: "user-b",
    isBlocked: blocked,
  });
});

it.each([
  { userId: "other", isBlocked: true },
  { userId: "user-b", isBlocked: "false" },
  { userId: "user-b" },
  null,
])("拒绝错误目标或畸形屏蔽响应 %j", async (body) => {
  const api = createUserApi({ fetch: async () => new Response(JSON.stringify(body)) }).forOrigin(
    ORIGIN,
  );
  await expect(api.getBlock(TOKEN, "user-b")).rejects.toMatchObject({ kind: "malformed" });
});

it("服务端业务码 SELF_BLOCK / FOLLOW_UNAVAILABLE 进 allowlist", async () => {
  for (const code of ["SELF_BLOCK", "FOLLOW_UNAVAILABLE"]) {
    const api = createUserApi({
      fetch: async () => new Response(JSON.stringify({ error: code }), { status: 400 }),
    }).forOrigin(ORIGIN);
    await expect(api.blockUser(TOKEN, "user-b")).rejects.toMatchObject({ serverCode: code });
  }
});
