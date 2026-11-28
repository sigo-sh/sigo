// 渲染进程请求打开的链接（终端里 ⌘ / Ctrl + 点击，SIGO-148）。窗口一律不开，网页与邮件链接交给系统浏览器。
// 纯函数，单测覆盖；Electron 接线在 main.ts。

const EXTERNAL_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

/** 能交给系统浏览器的链接返回规范化地址；其他协议或不合法的地址返回 undefined。 */
export function externalLinkTarget(url: string): string | undefined {
  if (!URL.canParse(url)) return undefined;
  const parsed = new URL(url);
  return EXTERNAL_PROTOCOLS.has(parsed.protocol) ? parsed.href : undefined;
}
