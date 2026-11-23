/** 平台 KV 由壳注入：浏览器同步 localStorage 与原生异步 KV 共用同一契约。 */
export interface Hip3BannerPreferenceStorage {
  readonly getItem: (key: string) => string | null | Promise<string | null>;
  readonly setItem: (key: string, value: string) => void | Promise<void>;
}

/** HIP-3 Deployer Disclaimer 确认的 storage key：全局一次（不按 dex / coin / viewer），对齐官方 HIP-3 disclaimer 的 discard key。 */
export const HIP3_DISCLAIMER_STORAGE_KEY = "sigla.perps.hip3-disclaimer-acknowledged.v1";
