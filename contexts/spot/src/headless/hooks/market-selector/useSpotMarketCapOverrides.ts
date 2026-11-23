/**
 * 现货 Market Cap 覆盖表（SIGLA-429，口径见 `displayedSpotMarketCap`）。
 *
 * **纯装饰品语义**：这张表只让少数币的市值更准，取不到就是自算值。故失败路径**静默**
 * ——不 toast、不错误 UI、不拦表格渲染，`data` 为空即回落。
 */
import { useQuery } from "@tanstack/react-query";

import { usePlatformRuntime } from "@sigla/runtime-registry";

import {
  EMPTY_SPOT_MARKET_CAP_OVERRIDES,
  spotMarketCapDisplayOf,
  type SpotMarketCapDisplay,
  type SpotMarketCapOverrides,
} from "../../../domain/calculators/displayedSpotMarketCap";
import { fetchSpotMarketCapOverrides } from "../../../infrastructure/market-cap/fetchSpotMarketCapOverrides";

/** 与服务端边缘缓存 TTL 同为 1h：客户端再刷也只会命中同一份缓存条目。 */
const OVERRIDE_STALE_MS = 60 * 60 * 1000;

/**
 * @param enabled **懒取**闸：没人看这张表的时候不发请求（web 传选择器是否展开，SIGLA-429 D6）。
 * @returns base L1 名（大写）→ 覆盖市值；未取到 / 失败一律空表。
 */
export function useSpotMarketCapOverrides(enabled: boolean): SpotMarketCapOverrides {
  const { api } = usePlatformRuntime();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- api 是平台运行时注入的页面常量（API origin 页面生命周期内不变），不参与缓存身份
  const { data } = useQuery({
    queryKey: ["spot", "market-cap-overrides"],
    queryFn: ({ signal }) => fetchSpotMarketCapOverrides(api, signal),
    enabled,
    staleTime: OVERRIDE_STALE_MS,
    gcTime: OVERRIDE_STALE_MS,
    refetchInterval: false,
    retry: 1,
  });

  return data ?? EMPTY_SPOT_MARKET_CAP_OVERRIDES;
}

/** 选择器现货市值展示口径（覆盖表懒取，失败静默回落自算值）；壳行投影只调它的方法。 */
export function useSpotMarketCapDisplay(enabled: boolean): SpotMarketCapDisplay {
  return spotMarketCapDisplayOf(useSpotMarketCapOverrides(enabled));
}
