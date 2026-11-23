/**
 * turbo 远程缓存 Worker（ADR-0316 §4，SIG-96）：实现 turbo 客户端用到的 `/v8/artifacts` 子集，数据落 R2。
 *
 * - R2 key = `<teamSlug>/<hash>`，与东京 ducktors/turborepo-remote-cache 时代的布局一致，存量对象直接可读。
 * - 鉴权：`Authorization: Bearer <token>`，两份 secret（逗号分隔）：`TURBO_WRITE_TOKENS`（CI，可 HEAD/GET/PUT）、
 *   `TURBO_READ_TOKENS`（本地等，只 HEAD/GET）；常量时间比较；team 只认 `sigla`。
 * - `GET /v8/artifacts/status` 不鉴权（健康探针，不含数据），其余端点先鉴权（401）再验 team（403）；读 token 发 PUT → 403。
 */

interface Env extends TurboCacheBindings {
  /** 可写（同时可读）的 bearer token，逗号分隔，只给 CI；secret，不在 wrangler.jsonc。 */
  TURBO_WRITE_TOKENS: string;
  /** 只读（HEAD / GET）的 bearer token，逗号分隔，给本地等；secret，不在 wrangler.jsonc。 */
  TURBO_READ_TOKENS: string;
}

const TEAM_SLUG = "sigla";
// turbo 的任务哈希是十六进制串；收窄字符集，杜绝 key 里出现 `/` `..` 之类的路径片段。
const HASH_PATTERN = /^[0-9a-zA-Z]{1,128}$/;
// turbo 上传时带的元数据头，原样存进 R2 customMetadata，下载时回出。
const DURATION_HEADER = "x-artifact-duration";
const TAG_HEADER = "x-artifact-tag";

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/v8/artifacts/status") {
      // `status` 也满足 HASH_PATTERN：其余方法在这里截住，不落到 `sigla/status` 这个 key 上。
      return request.method === "GET"
        ? Response.json({ status: "enabled" })
        : textResponse(405, "method not allowed");
    }
    if (!path.startsWith("/v8/artifacts/")) return textResponse(404, "not found");

    if (!env.TURBO_WRITE_TOKENS) {
      console.error("turbo-cache: secret TURBO_WRITE_TOKENS 未设置，拒绝全部请求");
      return textResponse(500, "server misconfigured");
    }
    const role = await authenticate(request, env);
    if (role === null) return textResponse(401, "unauthorized");
    const team = url.searchParams.get("slug") ?? url.searchParams.get("teamId");
    if (team !== TEAM_SLUG) return textResponse(403, "forbidden team");

    const rest = path.slice("/v8/artifacts/".length);
    if (rest === "events") {
      return request.method === "POST"
        ? new Response(null, { status: 200 })
        : textResponse(405, "method not allowed");
    }
    if (!HASH_PATTERN.test(rest)) return textResponse(400, "invalid hash");
    const key = `${team}/${rest}`;

    switch (request.method) {
      case "HEAD":
        return headArtifact(env.ARTIFACTS, key);
      case "GET":
        return getArtifact(env.ARTIFACTS, key);
      case "PUT":
        if (role !== "write") return textResponse(403, "read-only token");
        return putArtifact(env.ARTIFACTS, key, request);
      default:
        return textResponse(405, "method not allowed");
    }
  },
} satisfies ExportedHandler<Env>;

async function headArtifact(bucket: R2Bucket, key: string): Promise<Response> {
  const object = await bucket.head(key);
  if (object === null) return new Response(null, { status: 404 });
  return new Response(null, { status: 200, headers: artifactHeaders(object) });
}

async function getArtifact(bucket: R2Bucket, key: string): Promise<Response> {
  const object = await bucket.get(key);
  if (object === null) return textResponse(404, "artifact not found");
  return new Response(object.body, { status: 200, headers: artifactHeaders(object) });
}

async function putArtifact(bucket: R2Bucket, key: string, request: Request): Promise<Response> {
  // R2 流式写要求长度已知；turbo 上传恒带 Content-Length，缺了说明不是 turbo 客户端。
  if (request.headers.get("content-length") === null)
    return textResponse(411, "content-length required");
  if (request.body === null) return textResponse(400, "empty body");

  const customMetadata: Record<string, string> = {};
  const duration = request.headers.get(DURATION_HEADER);
  if (duration !== null) customMetadata["duration"] = duration;
  const tag = request.headers.get(TAG_HEADER);
  if (tag !== null) customMetadata["tag"] = tag;

  await bucket.put(key, request.body, {
    httpMetadata: { contentType: "application/octet-stream" },
    customMetadata,
  });
  return Response.json({ urls: [key] }, { status: 200 });
}

function artifactHeaders(object: R2Object): Headers {
  const headers = new Headers({
    "Content-Type": "application/octet-stream",
    "Content-Length": String(object.size),
  });
  const duration = object.customMetadata?.["duration"];
  const tag = object.customMetadata?.["tag"];
  if (duration !== undefined) headers.set(DURATION_HEADER, duration);
  if (tag !== undefined) headers.set(TAG_HEADER, tag);
  return headers;
}

/** 写 token 优先判（同时可读）；两份列表都做完整比较，不因命中早退。无效 / 缺失 → null。 */
async function authenticate(request: Request, env: Env): Promise<"write" | "read" | null> {
  const header = request.headers.get("Authorization") ?? "";
  const presentedToken = /^Bearer (.+)$/.exec(header)?.[1];
  if (presentedToken === undefined) return null;

  const presented = await sha256(presentedToken);
  const canWrite = await matchesAny(presented, env.TURBO_WRITE_TOKENS);
  const canRead = await matchesAny(presented, env.TURBO_READ_TOKENS ?? "");
  if (canWrite) return "write";
  return canRead ? "read" : null;
}

/** 与列表里每一枚 token 都做一次常量时间比较（先 SHA-256 定长），不因命中早退。 */
async function matchesAny(presented: ArrayBuffer, configured: string): Promise<boolean> {
  const tokens = configured
    .split(",")
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
  let authorized = false;
  for (const token of tokens) {
    if (crypto.subtle.timingSafeEqual(presented, await sha256(token))) authorized = true;
  }
  return authorized;
}

async function sha256(value: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
}

function textResponse(status: number, body: string): Response {
  return new Response(body, { status });
}
