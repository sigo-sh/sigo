/**
 * **Live 契约闸**：官方 rolling 系列的 `seriesSlug` 形态是否仍能被资产别名表认出（ADR-0079）。
 *
 * 为什么必须有这道闸：curated 排序的判据**依赖 Polymarket 的 slug 命名约定**——这是外部约定，
 * 我们无权也无从收到变更通知。一旦官方把 `sol-up-or-down-4h` 改成别的写法，代码不会报错、
 * 测试不会红，**卡片只会静默沉底**（本轮就是这么被 1H 的全名形态绊倒的：5M 用 ticker、1H 用全名，
 * 只看 5M 样本写出来的判据在 1H 面无声失效）。静默失效必须有一道打真环境的闸。
 *
 * **默认跳过**（ADR-0050/0051 分层：确定性层进 CI、Live 层手动）——CI 不该依赖外网。
 * 跑法：`LIVE_GAMMA=1 pnpm --filter @sigla/prediction test cryptoAssetSlugContract`
 */
import { describe, expect, it } from "vitest";

import { resolveCryptoAsset } from "../../domain/value-objects/cryptoTaxonomy";

/** 官方四个滚动档的 cadence tag。 */
const ROLLING_TAGS = ["5M", "15M", "1H", "4h"] as const;

interface GammaEventLite {
  readonly slug: string;
  readonly tags?: readonly { readonly slug?: string }[];
  readonly series?: readonly { readonly slug?: string }[];
}

async function fetchRolling(tag: string): Promise<readonly GammaEventLite[]> {
  const url =
    `https://gamma-api.polymarket.com/events?tag_slug=${tag}` +
    `&closed=false&active=true&order=volume24hr&ascending=false&limit=40`;
  const res = await fetch(url);
  expect(res.ok).toBe(true);
  return (await res.json()) as readonly GammaEventLite[];
}

describe.skipIf(!process.env["LIVE_GAMMA"])("crypto 资产 slug 约定（Live）", () => {
  for (const tag of ROLLING_TAGS) {
    it(`${tag} 档的每个 up-or-down 系列都能解析出资产`, async () => {
      const events = await fetchRolling(tag);
      expect(events.length).toBeGreaterThan(0);

      // 只断言 up-or-down 滚动系列（curated 排序真正作用的对象）；其它 market type 不在闸内。
      const unresolved = events
        .filter((e) => (e.series ?? []).some((s) => s.slug?.includes("-up-or-down-")))
        .filter((e) => {
          const tags = (e.tags ?? []).map((t) => t.slug).filter((s): s is string => Boolean(s));
          const seriesSlug = e.series?.[0]?.slug ?? null;
          return resolveCryptoAsset(tags, e.slug, seriesSlug) === null;
        })
        .map((e) => e.slug);

      expect(unresolved, `别名表认不出这些 ${tag} 系列——官方改了 slug 约定？`).toEqual([]);
    });
  }
});
