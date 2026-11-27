import { readFile, realpath, stat } from "node:fs/promises";
import { extname, join, sep } from "node:path";

import { WORKBENCH_HEADERS } from "./workbench-headers.ts";

// 桌面工作台的静态资源（ADR-0011）：协议 handler 直接从 web 产物目录返回文件，不经本机监听。
// 对应不到文件的页面路径（没有扩展名）返回 SPA 壳 `index.html`，由前端路由决定显示什么；
// 带扩展名的缺失文件（脚本、样式、字体等）返回 404，不拿 HTML 冒充。

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

const SHELL = "index.html";

function empty(status: number) {
  return new Response(null, { status, headers: WORKBENCH_HEADERS });
}

/**
 * 把 URL 路径拆成产物目录内的相对段。百分号解码后仍含分隔符、NUL 或 `.`/`..` 段的一律拒绝：
 * WHATWG URL 已规范掉字面和 `%2e` 形式的点段，剩下的只可能是编码过的分隔符这类穿越尝试。
 * 空段只允许出现在开头和结尾（`/`、`/a/`）；`//api/x`、`/a//b` 这类中间的空段不是产物里的路径，一律拒绝。
 */
function readSegments(pathname: string): string[] | undefined {
  const segments: string[] = [];
  const raws = pathname.split("/");
  for (const [index, raw] of raws.entries()) {
    if (!raw) {
      if (index === 0 || index === raws.length - 1) continue;
      return undefined;
    }
    let segment: string;
    try {
      segment = decodeURIComponent(raw);
    } catch {
      // 非法的百分号编码：不是产物里的文件名，按穿越尝试拒绝。
      return undefined;
    }
    if (segment === "." || segment === ".." || /[/\\\0]/.test(segment)) return undefined;
    segments.push(segment);
  }
  return segments;
}

/** web 产物目录的只读托管：只返回目录内的普通文件，其余页面路径交给 SPA 壳。 */
export class WorkbenchAssets {
  readonly #root: Promise<string>;

  constructor(directory: string) {
    // 先解析真实路径，后面按真实路径比对，符号链接指到目录外也读不到。
    this.#root = realpath(directory);
    // 产物目录缺失时不在启动时冒出未处理的 rejection；每次 serve 等同一个 promise，在那里报 500。
    this.#root.catch(() => undefined);
  }

  /**
   * 页面路径的 GET：存在的文件原样返回；没有扩展名的页面路径回退 SPA 壳；带扩展名的缺失文件和穿越尝试返回 404；
   * 产物目录或壳读不到时返回 500。所有响应都带安全头。
   */
  async serve(pathname: string): Promise<Response> {
    const segments = readSegments(pathname);
    if (!segments) return empty(404);
    try {
      const root = await this.#root;
      const file = segments.length ? await this.#locate(root, segments) : undefined;
      if (file) return await this.#respond(file);
      if (extname(segments.at(-1) ?? "")) return empty(404);
      return await this.#respond(join(root, SHELL));
    } catch (error: unknown) {
      // 产物目录不存在或文件读失败（构建不完整）：主进程记日志，渲染进程只拿到状态码。
      console.error(error);
      return empty(500);
    }
  }

  async #respond(file: string) {
    const body = await readFile(file);
    return new Response(new Uint8Array(body), {
      status: 200,
      headers: {
        ...WORKBENCH_HEADERS,
        "Content-Type": CONTENT_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
      },
    });
  }

  async #locate(root: string, segments: readonly string[]) {
    try {
      const file = await realpath(join(root, ...segments));
      if (!file.startsWith(root + sep)) return undefined;
      return (await stat(file)).isFile() ? file : undefined;
    } catch {
      // 不存在或读不到：交给调用方按页面路径或缺失文件处理。
      return undefined;
    }
  }
}
