/**
 * weatherFacetCopy — weather surface 侧栏 facet 的 i18n 文案（labels，票 03）。
 *
 * 与 `weatherFacets.ts`（server-safe 数据：slug/icon/树）分开：那边是清单，这边吃 Lingui。逐条**字面量**
 * `t\`...\``、不动态拼——Lingui 靠静态扫描抽取（ADR-0012/0059）。slug 是不翻译的 API 常量、只作 key；label 是
 * 显示名（照官网 curated）。缺 label 的 slug 兜底回 slug 本身（不炸、可见即可修）。
 */
import { useLingui } from "@lingui/react/macro";

import { WEATHER_FACET_ALL_SLUG } from "./weatherFacets";

/** slug → 显示名（含 All + Temperature 父 + High/Low 子档 + 各 vertical）。缺失键回落 slug 本身。 */
export function useWeatherFacetLabels(): (slug: string) => string {
  const { t } = useLingui();
  const labels: Record<string, string> = {
    [WEATHER_FACET_ALL_SLUG]: t`All`,
    temperature: t`Temperature`,
    "high-temperature": t`High Temp`,
    "low-temperature": t`Low Temp`,
    precipitation: t`Precipitation`,
    global: t`Global`,
    tornadoes: t`Tornadoes`,
    hurricanes: t`Hurricanes`,
    earthquakes: t`Earthquakes`,
    volcanoes: t`Volcanoes`,
    pandemics: t`Pandemics`,
  };
  return (slug: string) => labels[slug] ?? slug;
}
