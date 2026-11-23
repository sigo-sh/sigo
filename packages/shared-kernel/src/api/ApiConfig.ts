/**
 * ApiConfig — 第一方 API 面（`/api/*`）打哪个 origin 的**平台中立 seam**（ADR-0083 D8）。
 *
 * 与 `NetworkConfig` 同形：kernel 只出类，实例归壳的平台运行时（`PlatformRuntime.api`，ADR-0323 §3 /
 * ADR-0341）。context `headless/` 经 `usePlatformRuntime().api` 取，infrastructure 函数显式收 `api` 参数。
 * 消灭 `contexts/*` 里硬编码同源相对路径这条张力——`contexts/*` 平台中立，而「同源」
 * 是 web 壳的特权：mobile 本来就跨源，`apps/server` 独立部署后 web 也跨源。
 *
 * **未注入 = 同源**（`getBaseUrl()` 返回 `undefined`）：请求逐字节同注入前——ky 的 `baseUrl`
 * 与 `resolveUrl` 都对 falsy base 走「原样返回 `/api/...`」分支，由浏览器按 document base 解析。
 *
 * **核心不变量（同 ADR-0019 对网络的处理）：API origin 是页面生命周期常量。** 注入发生在
 * 壳启动早期、任何消费方发第一个请求之前，此后不变，故不提供变更订阅。
 */

/**
 * 归一化注入值：非 http(s) 绝对 URL 一律当「没配」，**只取 origin**。
 *
 * 🔴 只取 origin 是刻意的：所有消费方给的都是根相对路径（`/api/...`），无论走 ky `baseUrl`
 * 还是 `new URL(path, base)`，base 里的 path 段本来就会被根相对路径整段替换掉。留着它只会
 * 让配置看起来「生效了」而实际被丢——不如在入口就归一，让 `getBaseUrl()` 的返回值不撒谎。
 */
function normalizeBaseUrl(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}

export class ApiConfig {
  private baseUrl: string | undefined;

  /** 可在构造时播种（壳拿构建期常量直接建）；非法 / 空值 = 同源。 */
  constructor(initial?: string | null) {
    this.baseUrl = normalizeBaseUrl(initial);
  }

  /**
   * 壳 bootstrap 注入 API origin。非法 / 空值 = 不注入（保持同源）。
   * 须在任何消费方发第一个请求之前调用。
   */
  setBaseUrl(value: string | null | undefined): void {
    this.baseUrl = normalizeBaseUrl(value);
  }

  /** 当前 API origin；`undefined` = 同源（未注入）。 */
  getBaseUrl(): string | undefined {
    return this.baseUrl;
  }

  /**
   * 喂 ky `baseUrl` 选项的**可展开片段**：未注入时是空对象，请求逐字节同同源相对请求。
   * 之所以不直接展 `{ baseUrl: getBaseUrl() }`——`exactOptionalPropertyTypes` 下显式的
   * `undefined` 不合法，每个调用点都得自己写一遍守卫。
   *
   * 🔴 **逐请求现调**，别把结果烤进模块级 `ky.create`：那会快照到壳注入之前的空值。
   */
  baseUrlOption(): { baseUrl?: string } {
    return this.baseUrl === undefined ? {} : { baseUrl: this.baseUrl };
  }

  /**
   * 把根相对路径解析成实际请求 URL。给**非 ky 消费方**用（第三方 SDK / 裸 `fetch`）；
   * 走 ky 的消费方直接把 `getBaseUrl()` 喂 `baseUrl` 选项即可。
   */
  resolveUrl(path: string): string {
    if (this.baseUrl === undefined) return path;
    return new URL(path, this.baseUrl).toString();
  }
}
