/**
 * hotTopicCopy — Hot topics 榜每一行的**显示名**（ADR-0086 D2 的「缺展示 label 的候选不参赛」那条）。
 *
 * 榜上两种粒度各有既有的文案落点，本文件只是把它们并成一个「落点 → 名字」的问法，**不新增任何文案**：
 * - 一级分类行 → `categoryCopy` 的 `useCategoryLabels()`（= 顶部导航条那批 chip 的同一份）。
 * - facet 档行 → 该面侧栏的同一份字典（`surfaceFacetCopy` / `cryptoFacetCopy` / `weatherFacetCopy`）。
 *   ∴ 「榜上的主题名与我落地后看到的档名一致」是结构性的，不靠人对齐（PRD story 9）。
 *
 * 🔴 **缺文案返 `undefined`，不回落 slug**——三个侧栏字典自己的兜底是「回落 slug 本身」（侧栏语境下
 * 可见即可修），而榜上回落出来的就是 ADR 明禁的那种读不懂的裸串（`israel-x-iran`）。判据是「查出来的
 * 名字与 slug 逐字相同」：这既覆盖真缺键，也覆盖「文案写得和 slug 一模一样」——那两种情况对读者是同
 * 一件事。今天全仓零命中（`hotTopicCopy.test.tsx` 那道 parity 闸盯着，registry 加档忘配文案即红）。
 */
import type { HotTopicDestination } from "@sigla/prediction";

import { useCategoryLabels } from "../categoryCopy";
import { useCryptoFacetLabels } from "./facet/cryptoFacetCopy";
import { useSurfaceFacetLabels } from "./facet/surfaceFacetCopy";
import { useWeatherFacetLabels } from "./facet/weatherFacetCopy";

/** 落点 → 显示名；**缺文案（或文案与 slug 逐字相同）→ `undefined`**，该行不参赛。 */
export function useHotTopicLabels(): (destination: HotTopicDestination) => string | undefined {
  const categoryLabels = useCategoryLabels();
  const surfaceFacetLabel = useSurfaceFacetLabels();
  const cryptoFacetLabel = useCryptoFacetLabels();
  const weatherFacetLabel = useWeatherFacetLabels();

  return (destination) => {
    if (destination.kind === "category") return categoryLabels[destination.surface];
    // 按落点所在的面挑字典：crypto/weather 是 bespoke 面、档名各在自己那份里，其余九个面共用 surface 那份。
    const lookup =
      destination.surface === "crypto"
        ? cryptoFacetLabel
        : destination.surface === "weather"
          ? weatherFacetLabel
          : surfaceFacetLabel;
    const label = lookup(destination.facet);
    return label === destination.facet ? undefined : label;
  };
}
