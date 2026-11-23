import { describe, expect, it, vi } from "vitest";

import { isUnauthorizedUserApiError } from "../../domain/userApiError";
import { createUserApi } from "./userApi";

const ORIGIN = "https://api.testnet.sigla.pro";
const MAINNET = "https://api.sigla.pro";
const TOKEN = "A".repeat(43);
const ADDRESS = "0x1111111111111111111111111111111111111111";

function profileBody(extra: Record<string, unknown> = {}) {
  return {
    userId: "user-1",
    username: null,
    displayName: null,
    avatar: { kind: "preset", id: "default" },
    followerCount: 0,
    followingCount: 0,
    bio: null,
    showTradingStats: true,
    discoverable: true,
    walletAddress: ADDRESS,
    createdAt: "2026-10-01T00:00:00.000Z",
    usernameChangeAvailableAt: null,
    ...extra,
  };
}

interface RecordedRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: string;
}

function fetchOf(status: number, body: unknown) {
  const requests: RecordedRequest[] = [];
  const fetch = vi.fn(async (input: Request) => {
    requests.push({
      url: input.url,
      method: input.method,
      headers: input.headers,
      body: await input.text(),
    });
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, requests };
}

function apiOf(fetch: typeof globalThis.fetch, knownOrigins?: () => readonly string[]) {
  return createUserApi({ fetch, ...(knownOrigins === undefined ? {} : { knownOrigins }) });
}

describe("用户 API 客户端（按 origin）", () => {
  it("请求发往 forOrigin 绑定的 origin，而不是全局当前环境", async () => {
    const { fetch, requests } = fetchOf(200, profileBody());
    const api = apiOf(fetch).forOrigin(MAINNET);
    await api.getOwnProfile(TOKEN);
    expect(requests[0]?.url).toBe(`${MAINNET}/api/user/v1/me`);
    expect(requests[0]?.headers.get("Authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("旧 server 未下发 discoverable 时按默认「可被发现」解码，不整体 malformed", async () => {
    const { discoverable: _ignored, ...legacy } = profileBody();
    const { fetch } = fetchOf(200, legacy);
    const profile = await apiOf(fetch).forOrigin(ORIGIN).getOwnProfile(TOKEN);
    expect(profile.discoverable).toBe(true);
  });

  it("未知 / 非法 origin 安全失败，不发请求", async () => {
    const { fetch, requests } = fetchOf(200, profileBody());
    const provider = apiOf(fetch, () => [ORIGIN]);
    for (const origin of ["https://evil.example", "not-a-url"]) {
      try {
        provider.forOrigin(origin);
        throw new Error("expected forOrigin to reject");
      } catch (error) {
        expect(error).toMatchObject({ kind: "unavailable" });
      }
    }
    expect(requests).toHaveLength(0);
  });

  it("挑战：POST /auth/challenges 带地址", async () => {
    const { fetch, requests } = fetchOf(201, {
      challengeId: "id-1",
      requestId: "request-1",
      message: "sign this",
      expiresAt: "2026-10-24T08:05:00.000Z",
    });
    await expect(apiOf(fetch).forOrigin(ORIGIN).createLoginChallenge(ADDRESS)).resolves.toEqual({
      challengeId: "id-1",
      requestId: "request-1",
      message: "sign this",
      expiresAt: "2026-10-24T08:05:00.000Z",
    });
    expect(requests[0]).toMatchObject({
      url: `${ORIGIN}/api/user/v1/auth/challenges`,
      method: "POST",
      body: JSON.stringify({ walletAddress: ADDRESS }),
    });
  });

  it("读本人：未知响应字段被忽略，必需字段缺失 ⇒ malformed", async () => {
    const { fetch } = fetchOf(
      200,
      profileBody({
        futureField: "ok",
        avatar: { kind: "upload", url: "https://media.sigla.pro/avatars/u/1.webp" },
      }),
    );
    await expect(apiOf(fetch).forOrigin(ORIGIN).getOwnProfile(TOKEN)).resolves.toMatchObject({
      avatar: { kind: "upload", url: "https://media.sigla.pro/avatars/u/1.webp" },
    });

    const body = profileBody();
    delete (body as { walletAddress?: string }).walletAddress;
    const { fetch: broken } = fetchOf(200, body);
    await expect(apiOf(broken).forOrigin(ORIGIN).getOwnProfile(TOKEN)).rejects.toMatchObject({
      kind: "malformed",
    });
  });

  it("占用查询走身份作用域 GET 并准确解码", async () => {
    const { fetch, requests } = fetchOf(200, { username: "alice", available: false });
    await expect(
      apiOf(fetch).forOrigin(ORIGIN).checkUsernameAvailability(TOKEN, "alice"),
    ).resolves.toEqual({ username: "alice", available: false });
    expect(requests[0]?.url).toBe(`${ORIGIN}/api/user/v1/usernames/alice/availability`);
  });

  it("错误按语义分档；服务端业务码只放行 allowlist", async () => {
    await expect(
      apiOf(fetchOf(401, { error: "SESSION_INVALID" }).fetch)
        .forOrigin(ORIGIN)
        .getOwnProfile(TOKEN),
    ).rejects.toMatchObject({ kind: "unauthorized", status: 401, serverCode: "SESSION_INVALID" });

    await expect(
      apiOf(fetchOf(409, { error: "USERNAME_UNAVAILABLE" }).fetch)
        .forOrigin(ORIGIN)
        .setOwnUsername(TOKEN, "alice"),
    ).rejects.toMatchObject({ kind: "validation", serverCode: "USERNAME_UNAVAILABLE" });

    await expect(
      apiOf(
        fetchOf(409, {
          error: "USERNAME_COOLDOWN",
          retryAt: "2026-11-05T08:00:00.000Z",
        }).fetch,
      )
        .forOrigin(ORIGIN)
        .setOwnUsername(TOKEN, "alice"),
    ).rejects.toMatchObject({
      serverCode: "USERNAME_COOLDOWN",
      retryAt: "2026-11-05T08:00:00.000Z",
    });

    await expect(
      apiOf(fetchOf(429, { error: "RATE_LIMITED" }).fetch)
        .forOrigin(ORIGIN)
        .getOwnProfile(TOKEN),
    ).rejects.toMatchObject({ kind: "rate-limited" });
  });

  it("429 的安全 Retry-After：整数秒或 HTTP 日期，非法值忽略", async () => {
    const secondsFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "RATE_LIMITED" }), {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": "60" },
        }),
    ) as unknown as typeof globalThis.fetch;
    await expect(apiOf(secondsFetch).forOrigin(ORIGIN).getOwnProfile(TOKEN)).rejects.toMatchObject({
      kind: "rate-limited",
      retryAfterSeconds: 60,
    });

    const date = "2026-10-24T09:00:00.000Z";
    const dateFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "RATE_LIMITED" }), {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": date },
        }),
    ) as unknown as typeof globalThis.fetch;
    await expect(apiOf(dateFetch).forOrigin(ORIGIN).getOwnProfile(TOKEN)).rejects.toMatchObject({
      retryAt: date,
    });

    const badFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "RATE_LIMITED" }), {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": "soon-ish" },
        }),
    ) as unknown as typeof globalThis.fetch;
    const error = await apiOf(badFetch)
      .forOrigin(ORIGIN)
      .getOwnProfile(TOKEN)
      .catch((cause: unknown) => cause);
    expect((error as { retryAt?: string }).retryAt).toBeUndefined();
    expect((error as { retryAfterSeconds?: number }).retryAfterSeconds).toBeUndefined();
  });

  it("恶意 / 未知错误串与非法 retryAt 不进入错误对象", async () => {
    const error = await apiOf(
      fetchOf(409, { error: "SECRET_INTERNAL_STACK", retryAt: "not-a-date" }).fetch,
    )
      .forOrigin(ORIGIN)
      .setOwnUsername(TOKEN, "alice")
      .catch((cause: unknown) => cause);

    expect(error).toMatchObject({ kind: "validation", status: 409 });
    expect((error as { serverCode?: string }).serverCode).toBeUndefined();
    expect((error as { retryAt?: string }).retryAt).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain("SECRET_INTERNAL_STACK");
  });

  it("非 JSON 错误体 ⇒ 只保留状态码语义", async () => {
    const fetch = vi.fn(
      async () =>
        new Response("not json", { status: 500, headers: { "Content-Type": "text/plain" } }),
    ) as unknown as typeof globalThis.fetch;
    await expect(apiOf(fetch).forOrigin(ORIGIN).getOwnProfile(TOKEN)).rejects.toMatchObject({
      kind: "server",
      status: 500,
      serverCode: undefined,
    });
  });

  it("传输失败 ⇒ network；没配 origin 的 provider 不把请求打到相对路径", async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError("network request failed");
    }) as unknown as typeof globalThis.fetch;
    await expect(apiOf(fetch).forOrigin(ORIGIN).getOwnProfile(TOKEN)).rejects.toMatchObject({
      kind: "network",
    });
    try {
      apiOf(fetch).forOrigin("");
      throw new Error("expected forOrigin to reject");
    } catch (error) {
      expect(error).toMatchObject({ kind: "unavailable" });
    }
  });
});

describe("公开用户 API（SIGLA-1729）", () => {
  const publicUser = {
    userId: "user-1",
    username: "alice",
    displayName: null,
    avatar: { kind: "preset", id: "default" },
    followerCount: 7,
    followingCount: 3,
  };

  it("访客分页透传不透明游标和 limit，环境／方向独立，剔除私有字段", async () => {
    const { fetch, requests } = fetchOf(200, {
      items: [
        {
          user: { ...publicUser, walletAddress: ADDRESS, accessToken: TOKEN },
          followedAt: "2026-10-01T00:00:00.000Z",
        },
      ],
      nextCursor: "opaque_cursor-1",
    });
    const api = apiOf(fetch).forOrigin(ORIGIN);
    await expect(api.listFollows("user-1", "following", null, 2)).resolves.toEqual({
      items: [{ user: publicUser, followedAt: "2026-10-01T00:00:00.000Z" }],
      nextCursor: "opaque_cursor-1",
    });
    await api.listFollows("user-1", "followers", "opaque_cursor-1", 2);
    await apiOf(fetch).forOrigin(MAINNET).listFollows("user-2", "following", null, 20);
    expect(requests.map((request) => request.url)).toEqual([
      `${ORIGIN}/api/user/v1/users/user-1/following?limit=2`,
      `${ORIGIN}/api/user/v1/users/user-1/followers?limit=2&cursor=opaque_cursor-1`,
      `${MAINNET}/api/user/v1/users/user-2/following?limit=20`,
    ]);
    expect(requests.every((request) => !request.headers.has("Authorization"))).toBe(true);
  });

  it("地址身份反查返回公开资料或空结果；身份错配按 malformed 失败关闭", async () => {
    const profile = {
      ...publicUser,
      bio: null,
      joinedAt: "2026-10-01T00:00:00.000Z",
      walletAddress: ADDRESS,
    };
    const { fetch, requests } = fetchOf(200, profile);
    const api = apiOf(fetch).forOrigin(ORIGIN);
    await expect(api.findPublicUserByAddress(ADDRESS.toUpperCase())).resolves.toEqual(profile);
    expect(requests[0]?.url).toBe(
      `${ORIGIN}/api/user/v1/users/by-address/${ADDRESS.toUpperCase()}`,
    );
    expect(requests[0]?.headers.has("Authorization")).toBe(false);

    const { fetch: empty } = fetchOf(200, null);
    await expect(
      apiOf(empty).forOrigin(ORIGIN).findPublicUserByAddress(ADDRESS),
    ).resolves.toBeNull();

    const { fetch: mismatched } = fetchOf(200, {
      ...profile,
      walletAddress: "0x2222222222222222222222222222222222222222",
    });
    await expect(
      apiOf(mismatched).forOrigin(ORIGIN).findPublicUserByAddress(ADDRESS),
    ).rejects.toMatchObject({ kind: "malformed" });
  });

  it("交易员搜索：按 origin 发 q，解出用户 / 榜单 / 粉丝数，未知金额字段允许", async () => {
    const { fetch, requests } = fetchOf(200, {
      items: [
        {
          address: ADDRESS,
          user: {
            userId: "user-1",
            username: "hyena",
            displayName: "Hyena",
            avatar: { kind: "preset", id: "default" },
            followerCount: 12,
            walletAddress: ADDRESS,
            extra: "ignored",
          },
          leaderboardName: "hyena-whale",
          accountValue: "999.98",
          monthPnl: "-1204",
        },
        {
          address: null,
          user: {
            userId: "user-2",
            username: "hyun",
            displayName: null,
            avatar: { kind: "preset", id: "default" },
            followerCount: 312,
          },
          leaderboardName: null,
          accountValue: null,
          monthPnl: null,
        },
      ],
    });
    const api = apiOf(fetch).forOrigin(ORIGIN);
    await expect(api.searchTraders("hy ena")).resolves.toEqual([
      {
        address: ADDRESS.toLowerCase(),
        user: {
          userId: "user-1",
          username: "hyena",
          displayName: "Hyena",
          avatar: { kind: "preset", id: "default" },
          followerCount: 12,
          walletAddress: ADDRESS,
        },
        leaderboardName: "hyena-whale",
        accountValue: "999.98",
        monthPnl: "-1204",
      },
      {
        address: null,
        user: {
          userId: "user-2",
          username: "hyun",
          displayName: null,
          avatar: { kind: "preset", id: "default" },
          followerCount: 312,
        },
        leaderboardName: null,
        accountValue: null,
        monthPnl: null,
      },
    ]);
    expect(requests[0]?.url).toBe(`${ORIGIN}/api/user/v1/traders/search?q=hy+ena`);
    expect(requests[0]?.headers.has("Authorization")).toBe(false);
  });

  it("推荐交易员：GET /traders/recommended，解出 30D ROI 与可选身份", async () => {
    const { fetch, requests } = fetchOf(200, {
      items: [
        {
          address: ADDRESS,
          user: {
            userId: "user-1",
            username: "whale",
            displayName: "Whale",
            avatar: { kind: "preset", id: "default" },
            followerCount: 12,
            walletAddress: ADDRESS,
          },
          leaderboardName: "whale-fund",
          accountValue: "100000",
          monthPnl: "4200",
          monthRoi: "0.124",
          extra: "ignored",
        },
        {
          address: "0x2222222222222222222222222222222222222222",
          user: null,
          leaderboardName: null,
          accountValue: "20000",
          monthPnl: "100",
          monthRoi: "0.01",
        },
      ],
    });
    const api = apiOf(fetch).forOrigin(ORIGIN);
    await expect(api.listRecommendedTraders()).resolves.toEqual([
      {
        address: ADDRESS.toLowerCase(),
        user: {
          userId: "user-1",
          username: "whale",
          displayName: "Whale",
          avatar: { kind: "preset", id: "default" },
          followerCount: 12,
          walletAddress: ADDRESS,
        },
        leaderboardName: "whale-fund",
        monthPnl: "4200",
        monthRoi: "0.124",
      },
      {
        address: "0x2222222222222222222222222222222222222222",
        user: null,
        leaderboardName: null,
        monthPnl: "100",
        monthRoi: "0.01",
      },
    ]);
    expect(requests[0]?.url).toBe(`${ORIGIN}/api/user/v1/traders/recommended`);
    expect(requests[0]?.headers.has("Authorization")).toBe(false);
  });

  it("访客按稳定 ID 和用户名读取；只保留公开字段，不发送凭据", async () => {
    const profile = {
      ...publicUser,
      bio: "perp trader",
      joinedAt: "2026-10-01T00:00:00.000Z",
      walletAddress: ADDRESS,
    };
    const { fetch, requests } = fetchOf(200, { ...profile, accessToken: TOKEN });
    const api = apiOf(fetch).forOrigin(ORIGIN);
    await expect(api.getPublicProfile("user-1")).resolves.toEqual(profile);
    await expect(api.findPublicUser("alice")).resolves.toEqual(profile);
    expect(requests.map((request) => request.url)).toEqual([
      `${ORIGIN}/api/user/v1/users/user-1`,
      `${ORIGIN}/api/user/v1/users/by-username/alice`,
    ]);
    for (const request of requests) {
      expect(request.headers.has("Authorization")).toBe(false);
      expect(request.method).toBe("GET");
      expect(request.body).toBe("");
    }
  });
});

it("公开主页：地址缺席 = 未公开交易表现；地址出现但不合法 = malformed", async () => {
  const hidden = {
    userId: "user-1",
    username: "alice",
    displayName: null,
    avatar: { kind: "preset", id: "default" },
    followerCount: 0,
    followingCount: 0,
    bio: null,
    joinedAt: "2026-10-01T00:00:00.000Z",
  };
  const { fetch } = fetchOf(200, hidden);
  const result = await apiOf(fetch).forOrigin(ORIGIN).getPublicProfile("user-1");
  expect(result).toEqual(hidden);
  expect(result).not.toHaveProperty("walletAddress");
  const bad = fetchOf(200, { ...hidden, walletAddress: "0x123" }).fetch;
  await expect(apiOf(bad).forOrigin(ORIGIN).getPublicProfile("user-1")).rejects.toMatchObject({
    kind: "malformed",
  });
});

it.each([
  { username: null },
  { userId: "user-other" },
  { followerCount: -1 },
  { followingCount: "3" },
  { avatar: null },
  { avatar: { kind: "upload" } },
  { displayName: 42 },
])("公开响应畸形或身份不匹配时失败关闭：%j", async (override) => {
  const body = {
    userId: "user-1",
    username: "alice",
    displayName: null,
    avatar: { kind: "preset", id: "default" },
    followerCount: 0,
    followingCount: 0,
    bio: null,
    joinedAt: "2026-10-01T00:00:00.000Z",
    ...override,
  };
  const { fetch } = fetchOf(200, body);
  await expect(apiOf(fetch).forOrigin(ORIGIN).getPublicProfile("user-1")).rejects.toMatchObject({
    kind: "malformed",
  });
});

it("用户名响应必须对应精确目标，另一个用户不会被当作成功", async () => {
  const { fetch } = fetchOf(200, {
    userId: "user-2",
    username: "bob",
    displayName: null,
    avatar: { kind: "preset", id: "default" },
    followerCount: 0,
    followingCount: 0,
  });
  await expect(apiOf(fetch).forOrigin(ORIGIN).findPublicUser("alice")).rejects.toMatchObject({
    kind: "malformed",
  });
});

it.each([
  null,
  { items: null, nextCursor: null },
  { items: [], nextCursor: 42 },
  { items: [], nextCursor: "" },
  { items: [{ user: {}, followedAt: "2026-10-29T00:00:00.000Z" }], nextCursor: null },
  { items: [], accessToken: TOKEN },
])("公开分页畸形响应失败关闭，不误报末尾：%j", async (body) => {
  const { fetch } = fetchOf(200, body);
  await expect(
    apiOf(fetch).forOrigin(ORIGIN).listFollows("user-1", "followers", null, 20),
  ).rejects.toMatchObject({ kind: "malformed" });
});

it.each([0, 51, 1.5, NaN])("非法 limit %s 不发 HTTP", async (limit) => {
  const { fetch, requests } = fetchOf(200, {});
  await expect(
    apiOf(fetch).forOrigin(ORIGIN).listFollows("user-1", "followers", null, limit),
  ).rejects.toMatchObject({ kind: "validation" });
  expect(requests).toHaveLength(0);
});

describe("扫码配对（ADR-0207，ADR-0208）", () => {
  const BODY = {
    scanTicket: TOKEN,
    challengeId: "8b0b7c38-0a39-4c55-9d7b-1d6c5c0ab001",
    signature: `0x${"1".repeat(130)}`,
    actions: [],
  };
  const SCAN = {
    scanTicket: TOKEN,
    device: { client: "web", label: "Chrome on macOS", ua: "Mozilla/5.0", city: "Singapore" },
    agent: { address: "0x" + "A1".repeat(20), name: "sigla-abcdef" },
    sameNetwork: true,
    replace: null,
    noRoom: false,
    expiresAt: "2026-10-29T00:02:00.000Z",
  };

  it("扫码响应解出默认顶替对象（满额才有）与 noRoom", async () => {
    const replace = {
      sessionId: "s-mac",
      deviceLabel: "Chrome on macOS",
      agentName: "sigla-oldmac",
    };
    const { fetch } = fetchOf(200, { ...SCAN, replace });
    const scan = await apiOf(fetch).forOrigin(ORIGIN).scanPairing(TOKEN, "p".repeat(43));
    expect(scan).toMatchObject({
      replace,
      noRoom: false,
      agent: { address: "0x" + "a1".repeat(20) },
    });
    expect(scan).not.toHaveProperty("options");

    const free = fetchOf(200, SCAN);
    await expect(
      apiOf(free.fetch).forOrigin(ORIGIN).scanPairing(TOKEN, "p".repeat(43)),
    ).resolves.toMatchObject({ replace: null, noRoom: false });
  });

  it("扫码响应缺 noRoom / 顶替对象缺 agentName → malformed", async () => {
    const { noRoom: _noRoom, ...missing } = SCAN;
    for (const body of [missing, { ...SCAN, replace: { sessionId: "s-mac", deviceLabel: null } }]) {
      const { fetch } = fetchOf(200, body);
      await expect(
        apiOf(fetch).forOrigin(ORIGIN).scanPairing(TOKEN, "p".repeat(43)),
      ).rejects.toMatchObject({ kind: "malformed" });
    }
  });

  it("手机取消：凭扫码票据 POST decline", async () => {
    const { fetch, requests } = fetchOf(200, { status: "voided", reason: "declined" });
    await apiOf(fetch).forOrigin(ORIGIN).declinePairing(TOKEN, "p".repeat(43), TOKEN);
    expect(requests).toMatchObject([
      {
        method: "POST",
        url: `${ORIGIN}/api/user/v1/pairings/${"p".repeat(43)}/decline`,
        body: JSON.stringify({ scanTicket: TOKEN }),
      },
    ]);
  });

  it("扫码后名额被占满的 409 映射成带业务码的 UserApiError", async () => {
    const { fetch } = fetchOf(409, { error: "COMPUTER_LIMIT" });
    await expect(
      apiOf(fetch).forOrigin(ORIGIN).approvePairing(TOKEN, "p".repeat(43), BODY),
    ).rejects.toMatchObject({ kind: "validation", serverCode: "COMPUTER_LIMIT" });
  });

  it("挑战失效的 401 不当成会话失效（不该清手机登录）", async () => {
    const { fetch } = fetchOf(401, { error: "CHALLENGE_INVALID" });
    const error: unknown = await apiOf(fetch)
      .forOrigin(ORIGIN)
      .approvePairing(TOKEN, "p".repeat(43), BODY)
      .catch((reason: unknown) => reason);
    expect(isUnauthorizedUserApiError(error)).toBe(false);
  });
});
