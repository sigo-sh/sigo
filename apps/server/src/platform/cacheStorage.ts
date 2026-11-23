/**
 * Cloudflare Workers Cache API 的最小端口（`caches.default`）。
 *
 * DOM lib 的 `CacheStorage` 没有 `default`（那是 Workers 的扩展），而本仓刻意不引
 * `@cloudflare/workers-types`（见 `tsconfig.json`：平台能力一律以结构类型端口声明）。
 */
export interface EdgeCachePort {
  match(key: string): Promise<Response | undefined>;
  put(key: string, response: Response): Promise<void>;
}

/**
 * 当前运行时的默认边缘缓存；**拿不到就是 `undefined`**——`*.workers.dev` 上 Cache API 是空操作、
 * node 测试池里压根没有这个全局。调用方据此透明降级，不要在这里造假端口顶上去（那会让
 * 「以为缓存生效了」这类错误静默通过）。
 */
export function defaultEdgeCache(): EdgeCachePort | undefined {
  const storage = (globalThis as { caches?: { default?: EdgeCachePort } }).caches;
  return storage?.default;
}
