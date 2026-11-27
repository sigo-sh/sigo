import { readFile, realpath, stat } from "node:fs/promises";
import { extname, join, sep } from "node:path";

// 桌面工作台的静态资源（ADR-0011）：协议 handler 直接从 web 产物目录返回文件，不经本机监听。
// 对应不到文件的页面路径返回 SPA 壳 `index.html`，由前端路由决定显示什么。

/** 每个协议响应都带的安全头：内容与改动前的私有监听一致。 */
export const WORKBENCH_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; base-uri 'none'; frame-ancestors 'none'; frame-src 'none'; form-action 'self'",
};

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
};

const SHELL = "index.html";

/**
 * 把 URL 路径拆成产物目录内的相对段。百分号解码后仍含分隔符、NUL 或 `.`/`..` 段的一律拒绝：
 * WHATWG URL 已规范掉字面和 `%2e` 形式的点段，剩下的只可能是编码过的分隔符这类穿越尝试。
 */
function readSegments(pathname: string): string[] | undefined {
  const segments: string[] = [];
  for (const raw of pathname.split("/")) {
    if (!raw) continue;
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

function fileResponse(body: Buffer, file: string) {
  return new Response(new Uint8Array(body), {
    status: 200,
    headers: {
      ...WORKBENCH_HEADERS,
      "Content-Type": CONTENT_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
    },
  });
}

/** web 产物目录的只读托管：只返回目录内的普通文件，其余页面路径交给 SPA 壳。 */
export class WorkbenchAssets {
  readonly #root: Promise<string>;

  constructor(directory: string) {
    // 先解析真实路径，后面按真实路径比对，符号链接指到目录外也读不到。
    this.#root = realpath(directory);
  }

  /** 页面路径的 GET：存在的文件原样返回，找不到时回退 SPA 壳；穿越尝试返回 404。 */
  async serve(pathname: string): Promise<Response> {
    const segments = readSegments(pathname);
    if (!segments) return new Response(null, { status: 404, headers: WORKBENCH_HEADERS });
    const root = await this.#root;
    const file = segments.length ? await this.#locate(root, segments) : undefined;
    const target = file ?? join(root, SHELL);
    return fileResponse(await readFile(target), target);
  }

  async #locate(root: string, segments: readonly string[]) {
    try {
      const file = await realpath(join(root, ...segments));
      if (!file.startsWith(root + sep)) return undefined;
      return (await stat(file)).isFile() ? file : undefined;
    } catch {
      // 不存在或读不到：按页面路径处理，回退 SPA 壳。
      return undefined;
    }
  }
}
