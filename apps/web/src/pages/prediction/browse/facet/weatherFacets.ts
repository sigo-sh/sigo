/**
 * weatherFacets — weather surface 侧栏的**壳侧 curated 策展清单**（票 03，ADR-0075 D4/D5）。
 *
 * 分层（ADR-0010/0049）：facet 的**展示**（labels / icons / 顺序 / 两层树 / URL-slug）是壳的 UI 策展，住这里；
 * 内核 `@sigla/prediction`（`weatherTaxonomy`）只认「slug → 谓词」分桶。**URL slug = 策展别名 ≠ gamma tag**
 * （`high-temperature`→tag `highest-temperature`）——别名映射在内核谓词里坐实，本清单只用 URL slug（= BFF
 * facet 参 + 计数键 + path 段），故壳侧与内核对齐、无需再映射。
 *
 * **两层树**（ADR-0075 D4）：Temperature 父（`/weather/temperature` = 温度并集）展开 High Temp / Low Temp
 * 两子档。其余子分类扁平。照官网 Weather 科学伞原样镜像（含 Earthquakes/Volcanoes/Pandemics 非天气 vertical，
 * ADR-0075 D5）。labels 在 `weatherFacetCopy.ts`（Lingui）；图标是 lucide（仅客户端组件消费）。
 */
import {
  Activity,
  Biohazard,
  CloudRain,
  Globe,
  Mountain,
  Thermometer,
  ThermometerSnowflake,
  ThermometerSun,
  Tornado,
  Wind,
  type LucideIcon,
} from "lucide-react";

export interface WeatherFacetItem {
  /** URL slug（= path 段 + BFF facet 参 + 计数键）。不翻译的 API 常量。 */
  readonly slug: string;
  readonly icon: LucideIcon;
  /** 可选一层子档（仅 Temperature 有 High/Low）。 */
  readonly children?: readonly WeatherFacetItem[];
}

/** 子分类档（照官网侧栏顺序：Temperature〔High/Low〕/ Precipitation / Global / 科学 vertical）。 */
export const WEATHER_FACETS: readonly WeatherFacetItem[] = [
  {
    slug: "temperature",
    icon: Thermometer,
    children: [
      { slug: "high-temperature", icon: ThermometerSun },
      { slug: "low-temperature", icon: ThermometerSnowflake },
    ],
  },
  { slug: "precipitation", icon: CloudRain },
  { slug: "global", icon: Globe },
  { slug: "tornadoes", icon: Tornado },
  { slug: "hurricanes", icon: Wind },
  { slug: "earthquakes", icon: Activity },
  { slug: "volcanoes", icon: Mountain },
  { slug: "pandemics", icon: Biohazard },
];

/** 侧栏「All」哨兵（= 无 facet 选择，URL 无 facet 段；对应 BFF `facets.all` 计数）。 */
export const WEATHER_FACET_ALL_SLUG = "all";

/** 全部合法 facet slug（含 Temperature 父 + 两子档）——非法 → 落「全部」，侧栏常驻可切走。 */
const FACET_SLUG_SET = new Set<string>(
  WEATHER_FACETS.flatMap((f) => [f.slug, ...(f.children ?? []).map((c) => c.slug)]),
);

/** URL path 段是否为合法 weather facet slug（非法 → 落「全部」）。 */
export function isWeatherFacetSlug(slug: string | undefined): boolean {
  return slug !== undefined && FACET_SLUG_SET.has(slug);
}
