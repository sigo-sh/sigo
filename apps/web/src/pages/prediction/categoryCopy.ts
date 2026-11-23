/**
 * categoryCopy — 一级导航的 i18n 文案（chip label + 分类头 title/sub，prediction-top-nav ticket 02）。
 *
 * 文案照设计稿（`PRED_CATS` 显示名 + `CAT_META` 的 title/sub）；与 `predictionCategories.ts` 的
 * 纯数据分开：那边是 server-safe 的清单/slug 映射（路由 validateSearch 要 import），这边吃 Lingui。
 *
 * 逐条**字面量** `t\`...\``、不动态拼——Lingui 靠静态扫描抽取，拼出来的 key 抽不到（ADR-0012/0059）。
 * 各 map 按 key 联合**穷尽**打型：漏一个分类 = 类型错，而不是运行时渲出个空 chip。
 * 注意 label ≠ tag_slug（Economics→`economy`、Culture→`pop-culture`，映射见 predictionCategories）。
 */
import { useLingui } from "@lingui/react/macro";

import {
  TRENDING_CATEGORY_KEY,
  type CategoryNavKey,
  type PredictionCategoryKey,
} from "@sigla/prediction/shell";

/** chip 显示名（含 Trending）。穷尽 `CategoryNavKey` ⇒ 漏键编译不过。 */
export function useCategoryLabels(): Record<CategoryNavKey, string> {
  const { t } = useLingui();
  return {
    [TRENDING_CATEGORY_KEY]: t`Trending`,
    politics: t`Politics`,
    crypto: t`Crypto`,
    economics: t`Economics`,
    finance: t`Finance`,
    tech: t`Tech`,
    sports: t`Sports`,
    esports: t`Esports`,
    culture: t`Culture`,
    iran: t`Iran`,
    geopolitics: t`Geopolitics`,
    weather: t`Weather`,
  };
}

export interface CategoryCopy {
  readonly sub: string;
}

/**
 * 分类描述文案，渲在**网格正上方**那一行（ADR-0065 A-15 的 y 档）。
 *
 * ⚠️ 曾有 `title` 字段（= chip label 的复用），供页面 h1 用。A-15 把 h1 固定成「Prediction Markets」
 * 之后它没有消费者了——而分类名此刻正由高亮的 chip 表达，再印一遍是重复 ⇒ 删掉。
 * （删它零 i18n 影响：那个字段读的就是 `useCategoryLabels()`，chip 仍在用同一份。）
 *
 * 只覆盖 11 个 tag 分类；Trending 传 `undefined` 回 `null`（它没有这一行，规模统计在 `PredictionNav`）。
 */
export function useCategoryCopy(active: PredictionCategoryKey | undefined): CategoryCopy | null {
  const { t } = useLingui();
  const subs: Record<PredictionCategoryKey, string> = {
    politics: t`Elections, Trump, Congress and world leaders`,
    crypto: t`Up / Down, price targets and ranges · trades settle in pUSD`,
    economics: t`Rates, inflation and macro outcomes`,
    finance: t`Stocks, earnings, IPOs and market moves`,
    tech: t`Product launches, AI and the frontier`,
    sports: t`Live games and game-line markets`,
    esports: t`Match markets across CS2, LoL, Valorant and Dota 2`,
    culture: t`Film, music and awards`,
    iran: t`Ceasefire, nuclear talks and regional flashpoints`,
    geopolitics: t`Elections, treaties and world events`,
    weather: t`Daily high & low temperature markets · settle to the official station reading`,
  };
  return active ? { sub: subs[active] } : null;
}
