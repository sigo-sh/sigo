/**
 * sanitizeExternalLink —— 外部链接安全出口（SIGLA-1268）。
 *
 * 镜像官方前端 `VD` 的白名单：只放行 `http://` / `https://` 前缀且 `new URL()` 可解析的串，
 * 其余（`javascript:` 等 scheme、空串、无法解析）一律丢弃为 `undefined`。给「Spot Token
 * Links」官方写死表与 `tokenAnnotation` 外部注解两路共用——写死表虽是我方手抄的可信字面量，
 * 仍走同一出口，防表项抄错混进非法 scheme。
 */
const ALLOWED_PROTOCOLS: ReadonlySet<string> = new Set(["http://", "https://"]);

export function sanitizeExternalLink(url: string | undefined): string | undefined {
  if (url === undefined || url === "") return undefined;
  const hasAllowedProtocol = [...ALLOWED_PROTOCOLS].some((prefix) => url.startsWith(prefix));
  if (!hasAllowedProtocol) return undefined;
  try {
    const parsed = new URL(url);
    void parsed;
  } catch {
    return undefined;
  }
  return url;
}
