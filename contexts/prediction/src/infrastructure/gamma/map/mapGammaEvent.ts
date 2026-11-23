/**
 * mapGammaEvent — Gamma event DTO → domain `PredictionEvent` 的**防腐边界 mapper**（ACL，ADR-0065 决策 2）。
 *
 * 唯一处理 Polymarket stringified-JSON quirk 的地方：`outcomes`/`clobTokenIds`/`outcomePrices`
 * 一次性 `JSON.parse` + 按 index 对齐（`outcomes[i] ↔ clobTokenIds[i] ↔ outcomePrices[i]`）。
 * **也是 canonical side 的唯一裁定点**（SIGLA-564）：`canonicalOutcomes`（取数层贴的英文基线，
 * 同一套 index 对齐）→ `OutcomeToken.side`，`label` 仍是上游原文。裁定不许散到 domain 或壳。
 * malformed / null → 空数组守卫（safeBN 在 entity 内兜底 0），永不把怪癖泄漏给下游。
 * React-free（infrastructure 层铁律）。
 */
import { safeBNNullable } from "@sigla/shared-kernel";

import { canonicalSideOfEnglishLabel, OutcomeToken } from "../../../domain/entities/OutcomeToken";
import {
  PredictionEvent,
  type PredictionEventTeam,
} from "../../../domain/entities/PredictionEvent";
import { PredictionMarket } from "../../../domain/entities/PredictionMarket";
import type { GammaEventDto, GammaMarketDto, GammaSeriesDto } from "./gammaDto";

/** 上游指标有值且可被 BigNumber 解析时，才算可安全展示。 */
export function isPredictionEventMetricAvailable(
  value: GammaEventDto["volume"] | GammaEventDto["commentCount"],
): boolean {
  const normalized = safeBNNullable(value);
  return normalized !== null && normalized.isFinite();
}

/** 搜索结果行依赖的三个 event 级金额指标是否全部来自上游。 */
export function hasCompletePredictionEventMetrics(
  dto: Pick<GammaEventDto, "volume" | "volume24hr" | "liquidity">,
): boolean {
  return (
    isPredictionEventMetricAvailable(dto.volume) &&
    isPredictionEventMetricAvailable(dto.volume24hr) &&
    isPredictionEventMetricAvailable(dto.liquidity)
  );
}

/**
 * 解析 Polymarket stringified-JSON 数组；非串 / 空串 / malformed / 非数组 → `[]`。
 *
 * `export` 只给英文基线 join（`canonicalOutcomes.ts`）用——它要在**映射之前**比对两份 `outcomes`。
 * 抄第二份解析器就等于把 quirk 的处理从「唯一一处」变成两处，而两处迟早有一处先漂。
 */
export function parseStringifiedArray(raw: string | null | undefined): string[] {
  if (typeof raw !== "string" || raw === "") return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((v) => String(v)) : [];
  } catch {
    return [];
  }
}

/**
 * Gamma market DTO → `PredictionMarket`；两种情况丢弃该腿（→ null）：
 * ① 无对齐的 outcome token（空数组）；
 * ② **`active === false`**——negRisk 事件预留的**未激活占位槽**（`App A`…`Other`，price 0.5、vol 0，
 *    `closed:false` 故 isResolved 筛不掉），官网不显（详情/卡片/概率图都会冒假档）。**只丢显式 false，
 *    缺字段保守保留**（漏画一条活跃线比误杀更保守，同 `closed` 兜底哲学）；**与 `closed` 正交**——已结算
 *    腿是 `active:true+closed:true`（World Cup 淘汰候选），本筛不动它们（仍由 isResolved 承载）。
 */
function mapGammaMarket(dto: GammaMarketDto): PredictionMarket | null {
  if (dto.active === false) return null;
  const labels = parseStringifiedArray(dto.outcomes);
  const tokenIds = parseStringifiedArray(dto.clobTokenIds);
  const prices = parseStringifiedArray(dto.outcomePrices);
  // 索引对齐一次：三数组按最短长度对齐（label ↔ tokenId 必须成对，price 缺项 safeBN 兜底 0）。
  const pairCount = labels.length < tokenIds.length ? labels.length : tokenIds.length;
  if (pairCount === 0) return null;

  // canonical side 的**基线**：取数层贴上来的英文 `outcomes`（SIGLA-564）；没贴就拿 `outcomes` 自己当
  // 基线——英文请求下两者本就同一份，而被本地化又没拿到基线时侧别只能是 null（= 修之前的行为，
  // 卡片少画一张，绝不猜侧）。⚠️ 基线短于 labels 时逐项落空，**不许**改用 index 约定补（CONTEXT §isYesNo：
  // 非-Yes/No 两侧顺序不稳，靠 index 会静默买反侧）。
  const canonicalLabels = parseStringifiedArray(dto.canonicalOutcomes);
  const sideBaseline = canonicalLabels.length > 0 ? canonicalLabels : labels;

  const tokens: OutcomeToken[] = [];
  for (let i = 0; i < pairCount; i++) {
    const baselineLabel = sideBaseline[i];
    tokens.push(
      new OutcomeToken({
        clobTokenId: tokenIds[i]!,
        label: labels[i]!,
        price: prices[i] ?? 0,
        side: baselineLabel === undefined ? null : canonicalSideOfEnglishLabel(baselineLabel),
      }),
    );
  }
  // 主线排序键**只对赛盘读**——与线格式的条件下发（`shapeMarketDto`）同一条判据：浏览面的 wire 不给
  // 非赛盘发这三项，详情页却直连 gamma 拿得到，照读会让两条取数路径复原出不同的实体（一处静默不一致）。
  // 非赛盘整组落 `null`（**不是三个 0**）：0 会被读成真值，见 `MainLineRank`。
  const isSportsMarket = dto.sportsMarketType != null;
  return new PredictionMarket({
    id: dto.id,
    conditionId: dto.conditionId ?? "",
    groupItemTitle: dto.groupItemTitle ?? null,
    sportsMarketType: dto.sportsMarketType ?? null,
    line: dto.line ?? null,
    mainLineRank: isSportsMarket
      ? {
          competitive: dto.competitive ?? 0,
          volume: dto.volumeNum ?? 0,
          liquidity: dto.liquidityNum ?? 0,
        }
      : null,
    tokens,
    // 缺字段按「未结算」处理：漏画一条活跃线比误杀一条更保守。
    isResolved: dto.closed ?? false,
  });
}

/** 抽取 event `tags[]` 的 slug 数组；缺失 / 无 slug 的条目 → 跳过（守卫为空数组）。 */
function mapTagSlugs(tags: GammaEventDto["tags"]): string[] {
  // `!tags` 窄化掉 null/undefined，保留 `readonly GammaTagDto[]` 元素类型（不走 Array.isArray——它会把 readonly 数组
  // 拓成 any[]，丢掉 slug 的类型）。
  if (!tags) return [];
  const slugs: string[] = [];
  for (const tag of tags) {
    if (tag && typeof tag.slug === "string" && tag.slug !== "") slugs.push(tag.slug);
  }
  return slugs;
}

/**
 * 取所属系列（评论流归属的原料，ADR-0088 D2）：**取 `series[0]`**，缺失 / 空数组 → null。
 * 🔴 `series` 是数组、`length > 1` 也只取首项——「至多一个」是观测（100 条抽样 `{1:66, 0:34}`），
 * 不是上游契约，**不许写成不变量**（多出来的项不报错、不影响归属）。
 */
function firstSeries(series: GammaEventDto["series"]): GammaSeriesDto | null {
  // `!series` 窄化 null/undefined，保留 readonly 元素类型（同 mapTagSlugs 不走 Array.isArray 的理由）。
  if (!series) return null;
  const first = series[0];
  // 空 id 当作没有系列（同 event 侧 `if (!dto.id) return null` 的口径）：挂着空 id 的 ref 只会被
  // 端点白名单 400 掉，而症状是「评论区空」——那正是本票要防的静默形态。
  return first && first.id ? first : null;
}

/**
 * 抽取赛事双方队伍资料（顺序 = gamma 原序，**不重排、不判 home/away**，ADR-0078 D3）。
 *
 * **无名的条目跳过**（同 `mapTagSlugs` 跳过无 slug 的 tag）：队 ↔ 盘口两侧的对齐键就是队名字符串
 * （PRD D7），没有名字的队伍连挂到哪一侧都定不了，留着只会变成一条永远匹配不上的幽灵。
 * 其余四项各自 `|| null`（空串视为「没有」，防空串 src / 空串 hex 泄漏进 DOM）。
 */
function mapTeams(teams: GammaEventDto["teams"]): PredictionEventTeam[] {
  if (!teams) return [];
  const mapped: PredictionEventTeam[] = [];
  for (const team of teams) {
    const name = typeof team?.name === "string" ? team.name.trim() : "";
    if (name === "") continue;
    mapped.push({
      name,
      alias: team.alias || null,
      logo: team.logo || null,
      color: team.color || null,
      // 原样透传：`"0-0"` 这类占位串的「视同无」判据在投影（`normalizeTeamRecord`），不在 ACL。
      record: team.record || null,
    });
  }
  return mapped;
}

/** Gamma event DTO → `PredictionEvent`；缺 id/slug（无法定位/寻址）→ null。 */
export function mapGammaEvent(dto: GammaEventDto): PredictionEvent | null {
  if (!dto.id || !dto.slug) return null;
  const markets = (dto.markets ?? [])
    .map(mapGammaMarket)
    .filter((m): m is PredictionMarket => m !== null);
  const series = firstSeries(dto.series);
  return new PredictionEvent({
    id: dto.id,
    slug: dto.slug,
    title: (dto.title ?? "").trim(),
    // `||` 而非 `??`：空串 image 视为「无图」→ fallback icon → null（防空串 src 泄漏到 <img>）。
    imageUrl: dto.image || dto.icon || null,
    endDateIso: dto.endDate ?? null,
    volume: dto.volume ?? 0,
    volume24hr: dto.volume24hr ?? 0,
    liquidity: dto.liquidity ?? 0,
    metricsAvailable: hasCompletePredictionEventMetrics(dto),
    negRisk: dto.negRisk ?? false,
    tags: mapTagSlugs(dto.tags),
    seriesSlug: dto.seriesSlug ?? null,
    seriesId: series?.id ?? null,
    commentCount: dto.commentCount ?? 0,
    seriesCommentCount: series?.commentCount ?? null,
    isResolved: dto.closed ?? false,
    isNew: dto.new ?? false,
    createdAtIso: dto.createdAt ?? null,
    live: dto.live ?? false,
    ended: dto.ended ?? false,
    startTimeIso: dto.startTime ?? null,
    teams: mapTeams(dto.teams),
    // 原样透传（PRD D6/D8）：`score`/`period` 无上游契约、按 sport 异构，解析归卡片投影的白名单。
    // `||` 而非 `??`：空串视为「没有比分」（同 `imageUrl` / 队标那条），别把 "" 当成一种待解析的形态。
    score: dto.score || null,
    period: dto.period || null,
    markets,
  });
}
