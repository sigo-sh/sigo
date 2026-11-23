import { Hono } from "hono";

import { BOT_API_BASE, BOT_OAUTH_CALLBACK_PATH } from "@sigla/bot/contract";
import {
  appConnectReturnUrl,
  CLIENT_METADATA_PATH,
  CONNECT_COMPLETION_PARAM,
  connectorLogLine,
  openConnectOAuthState,
  type CompleteAuthorizationResult,
  type ConnectClient,
} from "@sigla/connectors/server";

import type { BotEnv } from "../../app";
import { methodGate } from "../../http";
import { readConnectStateKeys } from "../../platform/googleOAuth";
import { deploymentNetworkOf } from "../../platform/hlInfo";

// OAuth 共用回调与「已完成」页（SIGLA-2391 / SIGLA-2392 / SIGLA-2393，ADR-0289 §4 / ADR-0295 §5 / ADR-0302）。公开路由：浏览器顶层
// 跳转进来，不带会话。
// 路由挂在 `/v1` 子应用下（ADR-0319 §3），这里注册的是相对路径；对外拼的地址一律带 `BOT_API_BASE`。
// - `/connect/callback`：解开加密 `state`（AEAD + 10 分钟），按其中的所有者转进所有者 DO；DO 核 nonce（一次性）与 issuer、换 token。
//   重新授权已有账号即落；新账号停在待确认，回一个完成码。不管成败都只 302 到发起端的固定落点（`state` 里的 `client` 决定，不看 URL
//   参数），URL 不带任何连接信息，只在待确认时带完成码——它只经发起端自己的通道回去（见 `returnTarget`），发起端出示它才能确认
//   新连接。`state` 解不开 / 过期、草稿消费不了（重放）→ 400 页，什么都不动。
//   - web：发起页同 origin 的 `/connect-done.html`（apps/web 静态页），同源广播完成码后尝试 `window.close()`；
//   - mobile：`<scheme>://connections/done`（scheme 按部署网络，`sigla` / `sigla-testnet`），认证会话截住它即关（ASWebAuthenticationSession / Custom Tabs）；
//   - desktop：`/connect/done?app=desktop`，系统浏览器里显示「Return to Sigla」并尝试打开 `<scheme>://connections/done`，桌面 main
//     把窗口带到前台、把完成码交给渲染层。
// 两页都不进缓存、不被嵌入、不外带 Referer（回调 URL 里有授权码）。

/** 关窗脚本（CSP 按 sha256 放行；改了脚本要同步改哈希，`connector.integration.test.ts` 守）。 */
export const CONNECT_DONE_SCRIPT = "setTimeout(function(){window.close()},300)";
/** 桌面「已完成」页：自动点一次页内的「Open Sigla」链接（深链 scheme 随网络，放在链接上，脚本本身恒定、哈希不变）。 */
export const CONNECT_DESKTOP_SCRIPT =
  'setTimeout(function(){var a=document.getElementById("open");if(a)location.href=a.href},300)';
const SCRIPT_HASHES = {
  close: "sha256-MiG8UX2MvYwxUN3zq9oPcT/mbob8n92NG3Jl5QpLlSY=",
  desktop: "sha256-jCXbT4rnh9BDom66ElmCZVMM6CbJw0X+k1Zrenjt56c=",
} as const;

const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; script-src '${SCRIPT_HASHES.close}' '${SCRIPT_HASHES.desktop}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
} as const;

type PageScript = { readonly kind: "close" } | { readonly kind: "desktop"; readonly href: string };

function page(status: number, title: string, body: string, script: PageScript | null): Response {
  const action =
    script?.kind === "desktop"
      ? `<a id="open" href="${script.href}">Open Sigla</a><script>${CONNECT_DESKTOP_SCRIPT}</script>`
      : script?.kind === "close"
        ? `<script>${CONNECT_DONE_SCRIPT}</script>`
        : "";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>body{font:16px/1.5 system-ui,-apple-system,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b0c;color:#e8e8ea}main{max-width:360px;padding:24px;text-align:center}h1{font-size:20px;margin:0 0 8px}p{margin:0;color:#a0a0a8}a{display:inline-block;margin-top:20px;padding:10px 18px;border-radius:8px;background:#e8e8ea;color:#0b0b0c;text-decoration:none;font-weight:600}</style></head><body><main><h1>${title}</h1><p>${body}</p>${action}</main></body></html>`;
  return new Response(html, { status, headers: PAGE_HEADERS });
}

/** web 发起端 origin 下的「已完成」静态页（apps/web `public/connect-done.html`）：把完成码经同源广播交回发起页（ADR-0302）。 */
export const WEB_CONNECT_DONE_PATH = "/connect-done.html";

/** bot 自己的「已完成」页（完整线上路径，回调 302 落点）。 */
const CONNECT_DONE_PATH = `${BOT_API_BASE}/connect/done`;

/**
 * 回调结束后的落点（ADR-0295 §5，ADR-0302 修订）：按 `state` 里的发起端。新外部账号待确认时带完成码，只经发起端自己的通道回去——
 * web 落到发起页同 origin 的静态页（码在 fragment，不进任何服务器日志），由它同源广播给发起页；mobile 是认证会话截住的 `<scheme>://`
 * 回跳；桌面是系统浏览器里的「已完成」页再交给桌面 App 的深链。
 */
function returnTarget(
  env: { readonly HL_NETWORK: string },
  client: ConnectClient,
  result: CompleteAuthorizationResult,
): string {
  const code = result.completionCode;
  switch (client) {
    case "mobile":
      return appConnectReturnUrl(deploymentNetworkOf(env), code);
    case "desktop":
      return code === null
        ? `${CONNECT_DONE_PATH}?app=desktop`
        : `${CONNECT_DONE_PATH}?app=desktop&${CONNECT_COMPLETION_PARAM}=${code}`;
    case "web":
      if (result.returnOrigin === null) return CONNECT_DONE_PATH;
      return code === null
        ? `${result.returnOrigin}${WEB_CONNECT_DONE_PATH}`
        : `${result.returnOrigin}${WEB_CONNECT_DONE_PATH}#${CONNECT_COMPLETION_PARAM}=${code}`;
  }
}

/** 完成码形状（32 字节 base64url）：「已完成」页只把这个形状写进链接。 */
const COMPLETION_CODE = /^[A-Za-z0-9_-]{43}$/;

/** 回调查询参数的长度上限（授权码 / state / iss / error 都远小于它）。 */
const PARAM_MAX = 2048;

function param(url: URL, name: string): string | undefined {
  const value = url.searchParams.get(name);
  return value === null || value === "" || value.length > PARAM_MAX ? undefined : value;
}

export const connectRoutes = new Hono<BotEnv>()
  .all("/connect/callback", methodGate("GET"), async (c) => {
    const url = new URL(c.req.url);
    const sealed = param(url, "state");
    const opened =
      sealed === undefined
        ? ({ ok: false, reason: "malformed" } as const)
        : await openConnectOAuthState(await readConnectStateKeys(c.env), sealed, Date.now());
    if (!opened.ok) {
      console.warn(connectorLogLine("connect_callback_rejected", { reason: opened.reason }));
      return page(
        400,
        "This sign-in link has expired",
        "Go back to Sigla and connect again.",
        null,
      );
    }
    const result = await c.env.BOT_OWNER.getByName(opened.state.ownerId)
      .connectors()
      .completeConnectionAuthorization({
        state: opened.state,
        code: param(url, "code"),
        error: param(url, "error"),
        iss: param(url, "iss"),
      });
    console.log(
      connectorLogLine("connect_callback", {
        user_id: opened.state.ownerId,
        connector: opened.state.connectorId,
        result: result.outcome,
      }),
    );
    if (result.outcome === "rejected") {
      return page(
        400,
        "This sign-in link has already been used",
        "Go back to Sigla and connect again.",
        null,
      );
    }
    return c.redirect(returnTarget(c.env, opened.state.client, result), 302);
  })
  /**
   * CIMD 文档（SIGLA-2399，ADR-0289 §4 远端 MCP 段）：远端 MCP 授权服务器支持 Client ID Metadata Document 时，client_id 就是这份文档的
   * URL。按本次请求的 origin 拼，与共用回调同一 origin；公开、可缓存、只读。
   */
  .all(CLIENT_METADATA_PATH, methodGate("GET"), (c) => {
    const origin = new URL(c.req.url).origin;
    c.header("cache-control", "public, max-age=3600");
    return c.json({
      client_id: `${origin}${BOT_API_BASE}${CLIENT_METADATA_PATH}`,
      client_name: "Sigla",
      client_uri: "https://sigla.pro",
      redirect_uris: [`${origin}${BOT_OAUTH_CALLBACK_PATH}`],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
  })
  .all("/connect/done", methodGate("GET"), (c) => {
    if (c.req.query("app") !== "desktop") {
      return page(200, "You can close this window", "Return to Sigla to finish connecting.", {
        kind: "close",
      });
    }
    const code = c.req.query(CONNECT_COMPLETION_PARAM) ?? "";
    return page(200, "Return to Sigla", "You can close this tab.", {
      kind: "desktop",
      href: appConnectReturnUrl(
        deploymentNetworkOf(c.env),
        COMPLETION_CODE.test(code) ? code : null,
      ),
    });
  });
