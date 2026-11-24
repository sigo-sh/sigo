/**
 * expoClient 存会话 cookie 的 key 前缀（`<前缀>_cookie`）。官方服务沿用 `herdbeat`，
 * 其他服务按 origin 各存一份，切换服务不会串用或覆盖别的服务的会话。
 */
export function sessionStoragePrefix(service: URL, official: URL | undefined): string {
  if (official?.origin === service.origin) return "herdbeat";
  const port = service.port ? `_${service.port}` : "";
  return `herdbeat_${service.protocol.replace(":", "")}_${service.hostname}${port}`.replace(
    /[^A-Za-z0-9._-]/g,
    "_",
  );
}
