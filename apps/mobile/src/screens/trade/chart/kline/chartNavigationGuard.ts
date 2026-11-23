// K 线 WebView 的导航闸（SIGLA-1398 包 K2）：图表页是本地 bundle（file://），数据走原生桥，页面本身
// 不该跳去任何外部站点。放行本地页面与浏览器内部协议（about: / data: / blob:，TradingView 内部 iframe 与
// 资源用），其余（http(s) 等外链）一律拒绝——不交给 `Linking`，免得页面内容被诱导成「点一下就跳外站」。
const ALLOWED_PROTOCOLS = new Set(["file:", "about:", "data:", "blob:"]);

export function isAllowedChartNavigation(url: string): boolean {
  const match = /^([a-zA-Z][a-zA-Z0-9+.-]*:)/.exec(url);
  return match !== null && ALLOWED_PROTOCOLS.has(match[1].toLowerCase());
}
