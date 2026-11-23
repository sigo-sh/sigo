import { extname, join, resolve, sep } from "node:path";

/** 判断给定绝对路径是否为普通文件；注入式，单测不碰真实文件系统。 */
export type IsFile = (absolutePath: string) => Promise<boolean>;

const SPA_ENTRY = "index.html";

/**
 * 把 `app://sigla/<pathname>` 映射到渲染产物目录里的文件（ADR-0210 §3）。
 *
 * - 命中真实文件 → 该文件。
 * - 未命中且是「路由」（末段无扩展名，或 `.html`）→ `index.html`：SPA fallback，深路径 reload 不白屏。
 * - 未命中且带扩展名（`.js` / `.css` / 字体…）→ `null`，由调用方回 404。把 index.html 当 JS 喂回去
 *   只会换来一条难查的 MIME 报错，404 一眼可见。
 * - 解码失败或 `..` 逃出产物目录 → `null`。
 */
export async function resolveRendererFile(
  root: string,
  pathname: string,
  isFile: IsFile,
): Promise<string | null> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;

  const base = resolve(root);
  const candidate = resolve(join(base, decoded));
  if (candidate !== base && !candidate.startsWith(base + sep)) return null;

  if (candidate !== base && (await isFile(candidate))) return candidate;

  const extension = extname(candidate);
  if (extension === "" || extension === ".html") return join(base, SPA_ENTRY);
  return null;
}
