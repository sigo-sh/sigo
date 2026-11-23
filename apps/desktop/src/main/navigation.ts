/**
 * `scheme://host[:port]`。不用 `URL#origin`：Node 的 WHATWG URL 对非 special scheme（`app:`）一律给 `"null"`。
 * 解析失败返回 `null`。
 */
export function originOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

/** App 内导航放行判据：只认渲染层自己的 origin（ADR-0210 §4）。 */
export function isAppUrl(url: string, appOrigin: string): boolean {
  return originOf(url) === appOrigin;
}

const EXTERNAL_PROTOCOLS = new Set(["https:", "http:", "mailto:"]);

/** 能交给 `shell.openExternal` 的链接。`file:` / `javascript:` / 自定义 scheme 一律不放，免得被页面借道拉起本地程序。 */
export function isExternalOpenable(url: string): boolean {
  try {
    return EXTERNAL_PROTOCOLS.has(new URL(url).protocol);
  } catch {
    return false;
  }
}

/**
 * 记住的上次路由（`pathname + search + hash`）。只接受本 origin 的绝对路径，
 * 其余（外链、解析失败）返回 `null` 不记。
 */
export function appRouteOf(url: string, appOrigin: string): string | null {
  if (!isAppUrl(url, appOrigin)) return null;
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}
