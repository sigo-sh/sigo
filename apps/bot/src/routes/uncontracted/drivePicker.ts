import { Hono, type Context } from "hono";

import { BOT_API_BASE } from "@sigla/bot/contract";
import {
  appConnectReturnUrl,
  connectorLogLine,
  DRIVE_PICK_MAX,
  DRIVE_PICKER_PATH,
  parseDrivePickerTicket,
  type ConnectClient,
} from "@sigla/connectors/server";

import type { BotEnv } from "../../app";
import { methodGate } from "../../http";
import { readGoogleOAuthConfig } from "../../platform/googleOAuth";
import { deploymentNetworkOf } from "../../platform/hlInfo";

// Google Drive「添加文件」的 Picker 页（SIGLA-2401，ADR-0291 §3.3）。公开路由：三端在系统浏览器里打开（同授权交接），不带会话；凭的是
// URL fragment 里的一次性票据（发起端经 `POST /connections/:id/picker` 拿到）。
// - `GET /connect/drive-picker`：静态外壳（不含任何所有者数据）；`GET /connect/drive-picker.js`：页面脚本（CSP `script-src 'self'`）；
// - `POST /connect/drive-picker/session { ticket }`：领 Picker 配置与这个连接的 access token（只能一次）；
// - `POST /connect/drive-picker/files { ticket, fileIds }`：交回选择（只能一次），DO 逐个向 Drive 核过再进清单。
// 结束后按发起端回去：web 关窗、mobile / 桌面 `<scheme>://connections/done`（scheme 按部署网络；mobile 认证会话截住即关）。
// Referer 只外带 origin（Picker 的浏览器 API key 按 referrer 限定，票据在 fragment 里本就不外带）。
// 判官：https://developers.google.com/workspace/drive/picker/guides/sample

/** 页面脚本：读 fragment 票据（读完即从地址栏抹掉）→ 领配置 → 加载 Google 的 Picker 脚本 → 选完交回 → 回发起端。 */
export const DRIVE_PICKER_SCRIPT = `(function () {
  var title = document.getElementById("title");
  var body = document.getElementById("body");
  var action = document.getElementById("action");
  function show(heading, text) { title.textContent = heading; body.textContent = text; }
  function finish(heading, text, returnUrl) {
    show(heading, text);
    if (returnUrl) {
      action.href = returnUrl;
      action.hidden = false;
      setTimeout(function () { location.href = returnUrl; }, 300);
    } else {
      setTimeout(function () { window.close(); }, 600);
    }
  }
  var match = /^#t=([0-9a-f]{32}\\.[A-Za-z0-9_-]{43})$/.exec(location.hash);
  history.replaceState(null, "", location.pathname);
  if (!match) { show("This link has expired", "Go back to Sigla and try again."); return; }
  var ticket = match[1];
  function post(path, payload) {
    return fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      credentials: "omit",
    }).then(function (response) {
      if (!response.ok) throw new Error(String(response.status));
      return response.json();
    });
  }
  post("${BOT_API_BASE}${DRIVE_PICKER_PATH}/session", { ticket: ticket }).then(function (config) {
    var script = document.createElement("script");
    script.src = config.scriptUrl;
    script.onerror = function () { show("Google Drive isn't available", "Go back to Sigla and try again."); };
    script.onload = function () {
      gapi.load("picker", function () {
        var picker = google.picker;
        var view = new picker.DocsView(picker.ViewId.DOCS)
          .setMimeTypes("application/vnd.google-apps.document,application/vnd.google-apps.spreadsheet")
          .setIncludeFolders(false);
        new picker.PickerBuilder()
          .enableFeature(picker.Feature.MULTISELECT_ENABLED)
          .setOAuthToken(config.accessToken)
          .setDeveloperKey(config.apiKey)
          .setAppId(config.appId)
          .addView(view)
          .setCallback(function (data) {
            if (data.action === picker.Action.PICKED) {
              var ids = (data[picker.Response.DOCUMENTS] || []).map(function (doc) { return doc[picker.Document.ID]; });
              show("Adding files…", "");
              post("${BOT_API_BASE}${DRIVE_PICKER_PATH}/files", { ticket: ticket, fileIds: ids }).then(function (result) {
                finish("Files added", "Return to Sigla.", result.returnUrl);
              }, function () { show("Couldn't add the files", "Go back to Sigla and try again."); });
            } else if (data.action === picker.Action.CANCEL) {
              finish("No files added", "Return to Sigla.", config.returnUrl);
            }
          })
          .build()
          .setVisible(true);
      });
    };
    document.head.appendChild(script);
  }, function () { show("This link has expired", "Go back to Sigla and try again."); });
})();`;

const PAGE_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Choose files · Sigla</title><style>body{font:16px/1.5 system-ui,-apple-system,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b0c;color:#e8e8ea}main{max-width:360px;padding:24px;text-align:center}h1{font-size:20px;margin:0 0 8px}p{margin:0;color:#a0a0a8}a{display:inline-block;margin-top:20px;padding:10px 18px;border-radius:8px;background:#e8e8ea;color:#0b0b0c;text-decoration:none;font-weight:600}</style></head><body><main><h1 id="title">Opening Google Drive…</h1><p id="body"></p><a id="action" hidden>Open Sigla</a></main><script src="${BOT_API_BASE}${DRIVE_PICKER_PATH}.js"></script></body></html>`;

/** Google Picker 自己会拉的脚本与 iframe 来源（gapi 从 apis.google.com 起、Picker 界面是 docs.google.com 的 iframe）。 */
const GOOGLE_SCRIPT_SOURCES =
  "https://apis.google.com https://www.gstatic.com https://ssl.gstatic.com";
const GOOGLE_FRAME_SOURCES =
  "https://docs.google.com https://drive.google.com https://*.google.com";

function pageHeaders(scriptOrigin: string | null): Record<string, string> {
  const extra = scriptOrigin === null ? "" : ` ${scriptOrigin}`;
  return {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "referrer-policy": "strict-origin",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "content-security-policy": `default-src 'none'; script-src 'self' ${GOOGLE_SCRIPT_SOURCES}${extra}; frame-src ${GOOGLE_FRAME_SOURCES}${extra}; connect-src 'self'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src https: data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  };
}

/** App 端回跳的深链 scheme 随部署网络（与 `connect.ts` 同一张表，ADR-0303 §3）；web 关窗不回跳。 */
function returnUrlOf(env: { readonly HL_NETWORK: string }, client: ConnectClient): string | null {
  return client === "web" ? null : appConnectReturnUrl(deploymentNetworkOf(env));
}

/** 请求体上限：一次几十个文件 id，远小于它。 */
const MAX_BODY_BYTES = 16 * 1024;

/** 只认同源页面发来的 JSON（跨站提交即拒；票据本身才是凭证，这是多一道）。 */
async function pickerBody(c: Context<BotEnv>): Promise<Record<string, unknown> | null> {
  const origin = c.req.header("origin");
  if (origin !== undefined && origin !== new URL(c.req.url).origin) return null;
  if (!(c.req.header("content-type") ?? "").startsWith("application/json")) return null;
  const raw = await c.req.text();
  if (raw.length > MAX_BODY_BYTES) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const NO_STORE = { "cache-control": "no-store" } as const;

export const drivePickerRoutes = new Hono<BotEnv>()
  .all(DRIVE_PICKER_PATH, methodGate("GET"), (c) => {
    const google = readGoogleOAuthConfig(c.env);
    const scriptOrigin = google === null ? null : new URL(google.endpoints.pickerScriptUrl).origin;
    const local = scriptOrigin !== null && scriptOrigin !== "https://apis.google.com";
    return new Response(PAGE_HTML, {
      status: 200,
      headers: pageHeaders(local ? scriptOrigin : null),
    });
  })
  .all(`${DRIVE_PICKER_PATH}.js`, methodGate("GET"), () => {
    return new Response(DRIVE_PICKER_SCRIPT, {
      status: 200,
      headers: {
        "content-type": "text/javascript; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  })
  .all(`${DRIVE_PICKER_PATH}/session`, methodGate("POST"), async (c) => {
    const body = await pickerBody(c);
    const parsed = parseDrivePickerTicket(body?.["ticket"]);
    if (parsed === null) return c.json({ error: "EXPIRED" }, 404, NO_STORE);
    const opened = await c.env.BOT_OWNER.getByName(parsed.ownerId)
      .connectors()
      .openDrivePicker(parsed);
    console.log(
      connectorLogLine("drive_picker_opened", {
        user_id: parsed.ownerId,
        connector: "google_drive",
        result: opened === null ? "rejected" : "ok",
      }),
    );
    if (opened === null) return c.json({ error: "EXPIRED" }, 404, NO_STORE);
    return c.json(
      {
        accessToken: opened.accessToken,
        apiKey: opened.apiKey,
        appId: opened.appId,
        scriptUrl: opened.scriptUrl,
        returnUrl: returnUrlOf(c.env, opened.client),
      },
      200,
      NO_STORE,
    );
  })
  .all(`${DRIVE_PICKER_PATH}/files`, methodGate("POST"), async (c) => {
    const body = await pickerBody(c);
    const parsed = parseDrivePickerTicket(body?.["ticket"]);
    const fileIds = body?.["fileIds"];
    if (
      parsed === null ||
      !Array.isArray(fileIds) ||
      fileIds.length > DRIVE_PICK_MAX ||
      fileIds.some((id) => typeof id !== "string")
    ) {
      return c.json({ error: "VALIDATION_ERROR" }, 400, NO_STORE);
    }
    const result = await c.env.BOT_OWNER.getByName(parsed.ownerId)
      .connectors()
      .completeDrivePicker({
        ...parsed,
        fileIds: fileIds as string[],
      });
    console.log(
      connectorLogLine("drive_picker_completed", {
        user_id: parsed.ownerId,
        connector: "google_drive",
        result: result.ok ? "ok" : "rejected",
      }),
    );
    if (!result.ok) return c.json({ error: "EXPIRED" }, 404, NO_STORE);
    return c.json(
      { added: result.added, returnUrl: returnUrlOf(c.env, result.client) },
      200,
      NO_STORE,
    );
  });
