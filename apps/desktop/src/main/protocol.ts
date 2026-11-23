import { readFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { net, protocol } from "electron";

import { DESKTOP_APP_HOST, DESKTOP_APP_SCHEME } from "@sigla/desktop-bridge";

import { resolveRendererFile, type IsFile } from "./rendererFiles";

/**
 * 🔴 必须在 `app.whenReady()` 之前调用（Electron 硬约束）。
 * `standard` 让 `app://sigla/a/b` 按 http 语义解析相对路径与 origin；`secure` 让它算安全上下文
 * （WebCrypto / clipboard 等 API 需要）；`supportFetchAPI` + `corsEnabled` 让渲染层能从这个 origin 跨源打 API。
 */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: DESKTOP_APP_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
        codeCache: true,
      },
    },
  ]);
}

const isFile: IsFile = async (absolutePath) => {
  try {
    return (await stat(absolutePath)).isFile();
  } catch {
    return false;
  }
};

/**
 * 渲染产物根目录下的 CSP 文件（web `build:desktop` 产出，与 web `_headers` 同源生成）。
 * 与 `apps/web/scripts/content-security-policy.mjs` 的 `DESKTOP_CSP_FILE` 同一值——两个 app 不能互相 import。
 */
export const DESKTOP_CSP_FILE = "content-security-policy.txt";

/** 读产物里的 CSP；缺失 / 为空即抛——宁可启动失败，也不静默跑一个无 CSP 的壳。 */
export function readRendererCsp(rendererRoot: string): string {
  const policy = readFileSync(join(rendererRoot, DESKTOP_CSP_FILE), "utf8").trim();
  if (!policy) throw new Error(`${DESKTOP_CSP_FILE} 为空`);
  return policy;
}

/**
 * `app://sigla/` → 渲染产物目录；未命中路由回落 index.html（ADR-0210 §3）。
 * 每个响应都带 **enforce** 的 `Content-Security-Policy`（ADR-0210 §4）：文档靠它生效，
 * 由 `app://` 脚本起的 dedicated worker 按 CSP3 取自己脚本响应的头，故不只给 HTML。
 */
export function serveRendererBundle(rendererRoot: string, contentSecurityPolicy: string): void {
  protocol.handle(DESKTOP_APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.host !== DESKTOP_APP_HOST) return new Response(null, { status: 404 });

    const file = await resolveRendererFile(rendererRoot, url.pathname, isFile);
    if (!file) return new Response(null, { status: 404 });
    // `net.fetch(file://)` 按扩展名给 Content-Type，并以流返回；头不可变，转一手再加 CSP。
    const response = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(response.headers);
    headers.set("Content-Security-Policy", contentSecurityPolicy);
    return new Response(response.body, { status: response.status, headers });
  });
}
