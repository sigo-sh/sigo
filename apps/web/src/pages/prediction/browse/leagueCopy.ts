/**
 * leagueCopy — 赛事卡 footer 那格「联赛 / 项目」的**显示名**（PRD D13，票 06）。
 *
 * **不新增第二份文案表**：sports/esports 两面的侧栏档名早就在 `surfaceFacetCopy` 里（`dota-2` → `Dota 2`、
 * `league-of-legends` → `LoL`），本文件只是把它换成「卡片那一格该印什么」的问法。∴ 卡上印的名字与点进
 * 该档页看到的档名同源（与 `hotTopicCopy` 同一条理由）。
 *
 * 🔴 **缺文案返 `undefined`，不回落 slug**——侧栏字典自己的兜底是「回落 slug 本身」（侧栏语境下可见即可修），
 * 而卡上回落出来就是 `mobile-legends-bang-bang` 这种读不懂的裸串。判据同 `hotTopicCopy`：**查出来的名字与
 * slug 逐字相同即视为没有文案**（真缺键与「文案写得和 slug 一样」对读者是同一件事）。
 *
 * 名册在域层（`GAME_LEAGUE_SLUGS`），文案只在壳（Lingui）⇒ 「registry 有档而字典缺文案」这条 parity 闸
 * 物理上只能长在这一层，见 `leagueCopy.test.tsx`。
 */
import { useSurfaceFacetLabels } from "./facet/surfaceFacetCopy";

/** 联赛 / 项目 slug → 显示名；**无归属（null）或缺文案 → `undefined`**，卡上那一格整个不印。 */
export function useLeagueLabel(): (slug: string | null) => string | undefined {
  const facetLabel = useSurfaceFacetLabels();

  return (slug) => {
    if (slug === null) return undefined;
    const label = facetLabel(slug);
    return label === slug ? undefined : label;
  };
}
