const MAINNET_HOSTS = new Set([
  "api.hyperliquid.xyz",
  "api-ui.hyperliquid.xyz",
  "app.hyperliquid.xyz",
  "sigla.pro",
]);
const TESTNET_API_HOST = "api.hyperliquid-testnet.xyz";

/** 返回写套件必须在发出请求前阻断的环境违规；普通 testnet/静态资源请求返回 undefined。 */
export function testnetWriteNetworkViolation(rawUrl: string): string | undefined {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return undefined;
  }

  if (MAINNET_HOSTS.has(url.hostname)) {
    return `TESTNET_WRITE_GUARD: 请求命中 mainnet host ${url.hostname}`;
  }
  if (url.pathname.endsWith("/exchange") && url.hostname !== TESTNET_API_HOST) {
    return `TESTNET_WRITE_GUARD: /exchange 只能发往 ${TESTNET_API_HOST}，实际为 ${url.hostname}`;
  }
  return undefined;
}
