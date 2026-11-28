import { eq } from "drizzle-orm";
import { z } from "zod";

import {
  ACCOUNT_AUTH_PATH,
  accountProviderSchema,
  appleNativeSignInSchema,
  DESKTOP_CALLBACK_URL,
  DESKTOP_CLIENT_ID,
  DESKTOP_HANDOFF_PATH,
  desktopSignInParamSchema,
  isAllowedWebOrigin,
  WEB_HANDOFF_PATH,
  WEB_SIGN_IN_ORIGIN_PARAM,
} from "../contract.ts";
import { signInNatively, storeAppleRefreshToken } from "./apple.ts";
import {
  DESKTOP_CODE_COOKIE,
  type AccountsDatabase,
  type AccountServiceConfig,
  type AuthCookie,
  type AuthRuntime,
} from "./auth.ts";
import { readJsonBody } from "./http.ts";
import { accountSessions } from "./schema.ts";

/** 原生 Apple 登录的请求体上限：identity token 与授权码合计远小于此。 */
const MAX_APPLE_SIGN_IN_BODY = 16 * 1024;

// 登录交接：Web 与桌面经服务域发起第三方登录，回调后把会话换成一次性凭据交回客户端；iOS 原生 Apple 登录转成 better-auth 的 idToken 登录。

/**
 * iOS 原生 Apple 登录（见 apple.ts 的 signInNatively）。转成 better-auth 的 idToken 登录时仍经 handler，
 * 受按 IP 的登录限流约束；App 的来源头（expo-origin）原样转交。
 */
export async function signInWithApple(
  db: AccountsDatabase,
  request: Request,
  config: AccountServiceConfig,
  /** 经 better-auth handler 处理一个转成的登录请求（受按 IP 的登录限流约束）。 */
  forward: (request: Request) => Promise<Response>,
): Promise<Response> {
  const apple = config.apple;
  if (request.method !== "POST" || !apple) return new Response(null, { status: 404 });
  const input = appleNativeSignInSchema.safeParse(
    await readJsonBody(request, MAX_APPLE_SIGN_IN_BODY),
  );
  if (!input.success) return Response.json({ code: "invalid_request" }, { status: 400 });
  const headers = new Headers({ "Content-Type": "application/json" });
  for (const name of ["cf-connecting-ip", "expo-origin", "origin", "user-agent"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  return signInNatively(
    apple,
    input.data,
    (body) =>
      forward(
        new Request(new URL(ACCOUNT_AUTH_PATH + "/sign-in/social", request.url), {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        }),
      ),
    (sub, refreshToken) => storeAppleRefreshToken(db, config.secret, sub, refreshToken),
    async (token) => {
      await db.delete(accountSessions).where(eq(accountSessions.token, token));
    },
  );
}

const signInResponseSchema = z.object({ url: z.url() });

/**
 * Web 顶层跳到这里，服务在自己的域上写 OAuth state cookie，再跳去第三方授权页。
 * 内部转成 better-auth 的 POST /sign-in/social 并经 handler 处理，这样仍受按 IP 的登录限流约束。
 */
export function startWebSignIn(
  auth: AuthRuntime,
  request: Request,
  provider: string,
  config: AccountServiceConfig,
): Promise<Response> {
  // 本机工作台页面（回环来源）带上自己的 origin，登录完成后落回它；只接受 SIGO_WEB_ORIGIN 或回环来源。
  // 落点写进 better-auth 的 callbackURL，随 OAuth state 存在服务端，回调时不能被改。
  const origin = new URL(request.url).searchParams.get(WEB_SIGN_IN_ORIGIN_PARAM);
  if (origin === null) return startSignIn(auth, request, provider, WEB_HANDOFF_PATH);
  if (!isAllowedWebOrigin(config.webOrigin, origin))
    return Promise.resolve(new Response(null, { status: 400 }));
  const handoff = `${WEB_HANDOFF_PATH}?${new URLSearchParams({ [WEB_SIGN_IN_ORIGIN_PARAM]: origin })}`;
  return startSignIn(auth, request, provider, handoff);
}

/** 交接页的落点：callbackURL 里带的回环来源，或配置的 Web origin；再核对一次，不合格时回 Web。 */
function webLanding(request: Request, config: AccountServiceConfig): string {
  const origin = new URL(request.url).searchParams.get(WEB_SIGN_IN_ORIGIN_PARAM);
  return origin !== null && isAllowedWebOrigin(config.webOrigin, origin)
    ? origin
    : config.webOrigin;
}

/**
 * 桌面在系统浏览器里打开这里。state 与 code_challenge 原样交给 electron 插件：它在服务域记下这次请求，
 * 回调建立会话后签出授权码，交接页再深链回桌面。
 */
export function startDesktopSignIn(
  auth: AuthRuntime,
  request: Request,
  provider: string,
): Promise<Response> {
  const query = new URL(request.url).searchParams;
  const state = desktopSignInParamSchema.safeParse(query.get("state"));
  const challenge = desktopSignInParamSchema.safeParse(query.get("code_challenge"));
  if (!state.success || !challenge.success)
    return Promise.resolve(new Response(null, { status: 404 }));
  const electronQuery = new URLSearchParams({
    client_id: DESKTOP_CLIENT_ID,
    state: state.data,
    code_challenge: challenge.data,
  });
  return startSignIn(auth, request, provider, DESKTOP_HANDOFF_PATH, electronQuery);
}

async function startSignIn(
  auth: AuthRuntime,
  request: Request,
  provider: string,
  handoffPath: string,
  query?: URLSearchParams,
) {
  const parsed = accountProviderSchema.safeParse(provider);
  if (request.method !== "GET" || !parsed.success) return new Response(null, { status: 404 });
  const headers = new Headers({ "Content-Type": "application/json" });
  const ip = request.headers.get("cf-connecting-ip");
  if (ip) headers.set("cf-connecting-ip", ip);
  const response = await auth.handler(
    new Request(
      new URL(`${ACCOUNT_AUTH_PATH}/sign-in/social${query ? `?${query}` : ""}`, request.url),
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          provider: parsed.data,
          callbackURL: handoffPath,
          errorCallbackURL: handoffPath,
          disableRedirect: true,
        }),
      },
    ),
  );
  if (!response.ok) return new Response(null, { status: response.status === 429 ? 429 : 404 });
  const body = signInResponseSchema.safeParse(await response.json());
  if (!body.success) return new Response(null, { status: 502 });
  const redirect = new Headers({ Location: body.data.url, "Cache-Control": "no-store" });
  for (const cookie of response.headers.getSetCookie()) redirect.append("Set-Cookie", cookie);
  return new Response(null, { status: 302, headers: redirect });
}

/**
 * OAuth 回调后落到这里：把服务域上的 cookie 会话换成一次性 token，放进 Web 地址片段交给 Web，
 * 并清掉服务域 cookie。落点是配置的 Web origin，或登录起点登记的回环来源（`webLanding`），只取 origin、不接受路径。
 */
export async function completeWebSignIn(
  auth: AuthRuntime,
  request: Request,
  config: AccountServiceConfig,
): Promise<Response> {
  const target = new URL("/", webLanding(request, config));
  target.searchParams.set("service", config.serviceOrigin);
  const headers = new Headers({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  const cookies = await auth.cookies();
  // 清掉服务域上的会话与 OAuth state cookie：成功时会话已交给 Web，失败时也不留残余。
  expireCookies(headers, [cookies.session, cookies.state]);
  const failed = new URL(request.url).searchParams.has("error");
  const account = failed ? undefined : await auth.sessionAccount(request.headers);
  if (account) {
    const token = await auth.oneTimeToken(request.headers);
    target.hash = new URLSearchParams({ handoff: token }).toString();
  } else {
    target.hash = "error=sign_in_failed";
  }
  headers.set("Location", target.href);
  return new Response(null, { status: 302, headers });
}

/** 清掉服务域上的 cookie（Max-Age=0）：交接完成后浏览器里不留会话和中间状态。 */
function expireCookies(headers: Headers, cookies: AuthCookie[], httpOnly = true) {
  for (const cookie of cookies)
    headers.append(
      "Set-Cookie",
      `${cookie.name}=; Path=/; Max-Age=0;${httpOnly ? " HttpOnly;" : ""} SameSite=Lax${cookie.attributes.secure ? "; Secure" : ""}`,
    );
}

function readCookie(request: Request, name: string) {
  for (const pair of (request.headers.get("cookie") ?? "").split(";")) {
    const at = pair.indexOf("=");
    if (at > 0 && pair.slice(0, at).trim() === name) return pair.slice(at + 1).trim();
  }
}

/** 插件写的授权码是带填充、经 URL 编码的 base64url；深链里放去掉填充的形式。 */
function readDesktopCode(request: Request) {
  const raw = readCookie(request, DESKTOP_CODE_COOKIE);
  if (!raw || !/^[A-Za-z0-9_-]{16,1024}(%3D){0,2}$/.test(raw)) return;
  return raw.replace(/(%3D)+$/, "");
}

/**
 * OAuth 回调后落到这里：electron 插件已在服务域写下授权码 cookie（JSON{identifier,state} 的 base64url），
 * 原样放进深链片段交给桌面，并清掉服务域上的会话与中间 cookie。来源会话行保留到桌面兑换，
 * 插件兑换时要求它仍然有效；浏览器里已没有它的 cookie。落点固定为桌面回调地址。
 */
export async function completeDesktopSignIn(
  auth: AuthRuntime,
  request: Request,
): Promise<Response> {
  const cookies = await auth.cookies();
  const headers = new Headers({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  expireCookies(headers, [cookies.session, cookies.state, cookies.transferToken]);
  expireCookies(
    headers,
    [{ name: DESKTOP_CODE_COOKIE, attributes: cookies.session.attributes }],
    false,
  );
  const code = new URL(request.url).searchParams.has("error")
    ? undefined
    : readDesktopCode(request);
  headers.set(
    "Location",
    `${DESKTOP_CALLBACK_URL}#${code ? `token=${code}` : "error=sign_in_failed"}`,
  );
  return new Response(null, { status: 302, headers });
}
