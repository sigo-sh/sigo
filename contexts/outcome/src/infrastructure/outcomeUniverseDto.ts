/**
 * outcome 浏览 universe 的两个缓存单元（wire DTO）与它们的记忆化实体投影（ADR-0169）。
 *
 * 缓存层按「变化频率」拆成两条读（SIGLA-1153）：
 *   - {@link OutcomeMetaDto}：`outcomeMeta` / `outcomeTemplates` / `perpCategories`——市场名单、标题、分类，
 *     上市 / 下架级别的慢变；JSON 往返安全，**进 mobile 持久化白名单**。
 *   - {@link OutcomeMarketDataDto}：`allMids` 子集（供下单参考 mid） + spot asset ctx（Yes 概率 /
 *     持仓估值 mark / 24h 量 / OI 输入），30s 轮询的实时价；**不落盘**，冷启首帧为加载态而非旧值。
 *
 * 含 `BigNumber` 的 `OutcomeBrowseMarket` 一律现投影：静态部分按 meta DTO 引用记忆化（重活：标题 /
 * 分类 / slug / 结算说明只在 meta 变时算一次），实时叠加按（meta, live）两个引用记忆化——30s 轮询只
 * 重建 slot / question 外壳，不重跑 meta 投影。live 缺席（`undefined`）时叠加字段为 `undefined`，
 * 不填 0、不填旧值。
 */
import type { InfoClient } from "@nktkas/hyperliquid";
import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel/server";

import {
  outcomeOpenInterest,
  type OutcomeOpenInterestSide,
} from "../domain/calculators/outcomeOpenInterest";
import {
  outcomeNoCoin,
  outcomeYesCoin,
  type OutcomeBrowseMarket,
  type OutcomeIconIdentity,
  type OutcomeQuestion,
  type OutcomeSlot,
} from "../domain/entities/OutcomeQuestion";
import { resolveOutcomeCategory, type OutcomeCategory } from "../domain/metadata/outcomeCategory";
import { parseOutcomePipeMetadata } from "../domain/metadata/outcomePipeMetadata";
import {
  outcomeCategoryIcon,
  outcomeRecurringContract,
  resolveOutcomeQuestionPresentation,
} from "../domain/metadata/outcomeQuestionMetadata";
import { outcomeSearchMetadataValues } from "../domain/metadata/outcomeSearchMetadata";
import { projectOutcomeSettlementDetails } from "../domain/metadata/outcomeSettlementDetails";
import {
  resolveOutcomeQuestionSlug,
  resolveOutcomeSideSlugs,
  type OutcomeSlugParent,
} from "../domain/metadata/outcomeSlug";
import { outcomeTemplateId, type OutcomeTemplate } from "../domain/metadata/outcomeTemplate";
import { resolveOutcomePresentation } from "../domain/metadata/outcomeTemplatePresentation";
import { outcomeTimestampMs } from "../domain/metadata/outcomeTimestamp";
import { resolveOutcomeSideMetadata } from "../domain/value-objects/OutcomeSide";

/** HL `outcomeMeta` 原样（含 SDK schema 之外的 `venue` / `quoteToken` 透传字段，故不逐字段收窄）。 */
export type OutcomeMetaWire = Awaited<ReturnType<InfoClient["outcomeMeta"]>>;

/** spot asset ctx 中 outcome 投影用得到的字段（只留 outcome coin）。 */
export interface OutcomeAssetCtxDto {
  readonly coin: string;
  readonly dayNtlVlm: string;
  readonly circulatingSupply: string;
  readonly markPx: string;
}

/** 慢变 meta：市场名单 / 标题 / 分类（可落盘）。 */
export interface OutcomeMetaDto {
  readonly meta: OutcomeMetaWire;
  /** 解码后的模板（失败降级为空表）。 */
  readonly templates: ReadonlyArray<OutcomeTemplate>;
  /** HL `perpCategories` 原样 tuple 表（失败降级为空表）。 */
  readonly perpCategories: ReadonlyArray<readonly [string, string]>;
}

/** 实时市场数据：价 / 量 / OI 输入（只留 outcome coin；不落盘）。 */
export interface OutcomeMarketDataDto {
  /** `allMids` 中 outcome coin 的子集。 */
  readonly mids: Readonly<Record<string, string>>;
  readonly assetCtxs: ReadonlyArray<OutcomeAssetCtxDto>;
}

/** wire 的 venue：SDK schema 之外的字段，只认非空字符串，不猜测或补默认值。 */
function wireVenueOf(outcome: unknown): string | undefined {
  const venue = (outcome as { readonly venue?: unknown } | undefined)?.venue;
  return typeof venue === "string" && venue.length > 0 ? venue : undefined;
}

/**
 * 标的 / 分类图标都判不出时的最终兜底（SIGLA-1357）：壳按 `hash` 种子选兜底实心圆色
 * （{@link outcomeHashPaletteIndex}）。种子优先取首个 Yes coin（市场身份内最稳定的协议值），
 * 缺失（无 active slot）时退回身份 key。
 */
function outcomeHashIconFallback(
  yesCoin: string | undefined,
  identityKey: string,
): OutcomeIconIdentity {
  return { kind: "hash", seed: yesCoin ?? identityKey };
}

/** 静态投影的一项：live 字段全空的市场 + 它的 OI 所需 outcome 腿（含 question 的 fallback 腿）。 */
interface StaticEntry {
  readonly market: OutcomeBrowseMarket;
  readonly openInterestOutcomeIds: ReadonlyArray<number>;
}

interface StaticProjection {
  /** live 缺席时的投影结果（live 字段为 undefined）。 */
  readonly markets: ReadonlyArray<OutcomeBrowseMarket>;
  readonly entries: ReadonlyArray<StaticEntry>;
}

const staticProjections = new WeakMap<OutcomeMetaDto, StaticProjection>();

function projectStatic(dto: OutcomeMetaDto): StaticProjection {
  const { meta } = dto;
  const templates = new Map(dto.templates.map((template) => [template.id, template]));
  const perpCategories: ReadonlyMap<string, string> = new Map(dto.perpCategories);
  const templateCategories = new Map(
    [...templates].flatMap(([id, template]): Array<[string, string]> =>
      template.category === undefined ? [] : [[id, template.category]],
    ),
  );
  const categoryOf = (name: string, description: string, title: string): OutcomeCategory =>
    resolveOutcomeCategory({ name, description, title, templateCategories, perpCategories });

  // outcome ID → name 索引
  const outcomeById = new Map(meta.outcomes.map((o) => [o.outcome, o]));
  /** recurring outcome 的 `expiry`（官方：合约结算的确切时刻）；其余 metadata 不折进结算时刻。 */
  const settlesAtOf = (description: string): number | undefined =>
    outcomeTimestampMs(parseOutcomePipeMetadata(description)["expiry"]);

  const ownedOutcomeIds = new Set<number>();
  for (const question of meta.questions) {
    for (const outcomeId of question.namedOutcomes) ownedOutcomeIds.add(outcomeId);
    for (const outcomeId of question.settledNamedOutcomes) ownedOutcomeIds.add(outcomeId);
    ownedOutcomeIds.add(question.fallbackOutcome);
  }

  const projectSlot = (
    outcomeId: number,
    slugParent: OutcomeSlugParent | undefined,
    nameOverride?: string,
  ): OutcomeSlot => {
    const outcome = outcomeById.get(outcomeId);
    const outcomePresentation =
      outcome === undefined
        ? undefined
        : resolveOutcomePresentation({
            name: outcome.name,
            description: outcome.description,
            sideSpecs: outcome.sideSpecs,
            templates,
          });
    const yesCoin = outcomeYesCoin(outcomeId);
    // quoteToken 不在 SDK valibot 声明里，但 testnet 实测 outcomeMeta.outcomes[] 透传该字段。
    const quoteToken = (outcome as { quoteToken?: string } | undefined)?.quoteToken ?? "USDC";
    const venue = wireVenueOf(outcome);
    const sideSlugs =
      outcome === undefined
        ? undefined
        : resolveOutcomeSideSlugs(
            {
              name: outcome.name,
              description: outcome.description,
              sideNames: outcome.sideSpecs.map((side) => side.name),
              venue,
              question: slugParent,
            },
            templates,
          );
    return {
      outcomeId,
      name: nameOverride ?? outcomePresentation?.name ?? String(outcomeId),
      yesCoin,
      // 实时叠加字段在 `overlayLive` 填；静态投影一律「未知」。
      yesChance: undefined,
      noChance: undefined,
      volume24h: undefined,
      noVolume24h: undefined,
      yesMarkPx: undefined,
      noMarkPx: undefined,
      yesOrderMidPx: undefined,
      noOrderMidPx: undefined,
      quoteToken,
      ...(venue === undefined ? {} : { venue }),
      ...(outcome === undefined
        ? {}
        : {
            sides: resolveOutcomeSideMetadata(
              outcomeId,
              outcome.sideSpecs.map((side, index) => ({
                label: outcomePresentation?.sideNames[index] ?? "",
                ...(side.token === undefined ? {} : { token: side.token }),
              })),
            ),
          }),
      ...(sideSlugs === undefined ? {} : { sideSlugs }),
    };
  };

  // 市场 → 它的 OI 所需 outcome 腿；live 叠加时按腿查 ctx。
  const openInterestIdsByMarket = new Map<OutcomeBrowseMarket, ReadonlyArray<number>>();

  const questions = meta.questions
    .map((q): OutcomeQuestion => {
      const presentation = resolveOutcomeQuestionPresentation(q.name, q.description, templates);
      const category = categoryOf(q.name, q.description, presentation.name);
      const settled = new Set(q.settledNamedOutcomes);
      const activeIds = q.namedOutcomes.filter(
        (id) => id !== q.fallbackOutcome && !settled.has(id),
      );
      const slugParent: OutcomeSlugParent = {
        slug: resolveOutcomeQuestionSlug(
          {
            name: q.name,
            description: q.description,
            namedOutcomeCount: q.namedOutcomes.length,
            hasVenue: [q.fallbackOutcome, ...q.namedOutcomes].some(
              (id) => wireVenueOf(outcomeById.get(id)) !== undefined,
            ),
          },
          templates,
        ),
        templateId: outcomeTemplateId(q.name),
      };

      const slots = activeIds.map((id) => {
        const outcome = outcomeById.get(id);
        const recurringIndex = Number.parseInt(
          parseOutcomePipeMetadata(outcome?.description ?? "")["index"] ?? "",
          10,
        );
        const recurringSlotName = Number.isInteger(recurringIndex)
          ? presentation.slotNameOverrides[recurringIndex]
          : undefined;
        return projectSlot(id, slugParent, recurringSlotName);
      });

      const venue = slots[0]?.venue;
      const market: OutcomeQuestion = {
        identity: { kind: "question", questionId: q.question },
        questionId: q.question,
        fallbackOutcomeId: q.fallbackOutcome,
        name: presentation.name,
        category,
        subCategory: presentation.subCategory,
        icon:
          presentation.icon ??
          outcomeCategoryIcon(category, presentation.subCategory) ??
          outcomeHashIconFallback(slots[0]?.yesCoin, `question:${q.question}`),
        ...(venue === undefined ? {} : { venue }),
        settlesAt: settlesAtOf(q.description),
        recurring: outcomeRecurringContract(q.description),
        searchKeywords: [
          ...outcomeSearchMetadataValues(q.name, q.description, templates),
          ...activeIds.flatMap((id) => {
            const outcome = outcomeById.get(id);
            return outcome === undefined
              ? []
              : outcomeSearchMetadataValues(outcome.name, outcome.description, templates);
          }),
        ],
        settlementDetails: projectOutcomeSettlementDetails({
          title: presentation.name,
          description: q.description,
          slots: slots.map((slot) => {
            const outcome = outcomeById.get(slot.outcomeId);
            const recurringIndex = Number.parseInt(
              parseOutcomePipeMetadata(outcome?.description ?? "")["index"] ?? "",
              10,
            );
            return {
              name: slot.name,
              quoteToken: slot.quoteToken,
              sides: slot.sides,
              recurringIndex: Number.isInteger(recurringIndex) ? recurringIndex : undefined,
            };
          }),
        }),
        slots,
        openInterest: undefined,
        firstYesCoin: slots[0]?.yesCoin,
      };
      // fallback 腿不可交易、不进 slots，但官方把它算进 OI（实测漏算会少一档）。
      openInterestIdsByMarket.set(market, [...activeIds, q.fallbackOutcome]);
      return market;
    })
    .filter((question) => question.slots.length > 0);

  const standalone = meta.outcomes
    .filter((outcome) => !ownedOutcomeIds.has(outcome.outcome))
    .map((outcome): OutcomeBrowseMarket => {
      const presentation = resolveOutcomePresentation({
        name: outcome.name,
        description: outcome.description,
        sideSpecs: outcome.sideSpecs,
        templates,
      });
      const marketPresentation = resolveOutcomeQuestionPresentation(
        presentation.name,
        outcome.description,
        templates,
      );
      // 图标/subCategory 吃 wire 原始 name（`template:<id>` 原样）：`marketPresentation` 喂的是
      // 已人类化的 `presentation.name`，模板分支判不出 `outcomeTemplateId`，取不到 hlPerp 标的/子类
      // （SIGLA-1357）。`.name` 仍用 `marketPresentation.name`，不改展示名口径。
      const iconPresentation = resolveOutcomeQuestionPresentation(
        outcome.name,
        outcome.description,
        templates,
      );
      // 分类吃 wire 原始 name / description，不吃人类化后的名字。
      const category = categoryOf(outcome.name, outcome.description, marketPresentation.name);
      const slot = projectSlot(outcome.outcome, undefined, presentation.name);
      const market: OutcomeBrowseMarket = {
        identity: { kind: "standalone", outcomeId: outcome.outcome },
        outcomeId: outcome.outcome,
        name: marketPresentation.name,
        category,
        subCategory: iconPresentation.subCategory,
        icon:
          iconPresentation.icon ??
          outcomeCategoryIcon(category, iconPresentation.subCategory) ??
          outcomeHashIconFallback(slot.yesCoin, `standalone:${outcome.outcome}`),
        ...(slot.venue === undefined ? {} : { venue: slot.venue }),
        settlesAt: settlesAtOf(outcome.description),
        recurring: outcomeRecurringContract(outcome.description),
        searchKeywords: outcomeSearchMetadataValues(outcome.name, outcome.description, templates),
        settlementDetails: projectOutcomeSettlementDetails({
          title: marketPresentation.name,
          description: outcome.description,
          slots: [
            {
              name: slot.name,
              quoteToken: slot.quoteToken,
              sides: slot.sides,
              recurringIndex: undefined,
            },
          ],
        }),
        slots: [slot],
        openInterest: undefined,
        firstYesCoin: slot.yesCoin,
      };
      openInterestIdsByMarket.set(market, [outcome.outcome]);
      return market;
    });

  const markets = [...questions, ...standalone];
  return {
    markets,
    entries: markets.map((market) => ({
      market,
      openInterestOutcomeIds: openInterestIdsByMarket.get(market) ?? [],
    })),
  };
}

function staticProjectionOf(meta: OutcomeMetaDto): StaticProjection {
  const cached = staticProjections.get(meta);
  if (cached) return cached;
  const projected = projectStatic(meta);
  staticProjections.set(meta, projected);
  return projected;
}

/** 在静态投影上叠加实时市场数据：只重建 slot / market 外壳，不重跑 meta 投影。 */
function overlayLive(
  base: StaticProjection,
  live: OutcomeMarketDataDto,
): ReadonlyArray<OutcomeBrowseMarket> {
  const { mids, assetCtxs } = live;
  const volumeByCoin = new Map(assetCtxs.map((ctx) => [ctx.coin, safeBN(ctx.dayNtlVlm)]));
  // 展示概率与持仓估值 mark 同源逐侧取 ctx markPx（SIGLA-1449）；allMids 另供下单参考 mid
  // （yesOrderMidPx/noOrderMidPx），两者不从另一侧补数。
  const chanceByCoin = new Map(
    assetCtxs.map((ctx) => [
      ctx.coin,
      ctx.markPx === undefined ? undefined : new BigNumber(ctx.markPx),
    ]),
  );
  // OI 的两项输入取自 spot asset ctx（wire 上 outcome ctx 没有 openInterest 字段）。
  const openInterestSideByCoin = new Map(
    assetCtxs.map((ctx): [string, OutcomeOpenInterestSide] => [
      ctx.coin,
      { circulatingSupply: safeBN(ctx.circulatingSupply), markPx: safeBN(ctx.markPx) },
    ]),
  );
  /** 一条腿的两侧 OI 输入；wire 缺该 coin 时该侧不贡献。 */
  const openInterestSidesOf = (outcomeId: number): ReadonlyArray<OutcomeOpenInterestSide> =>
    [outcomeYesCoin(outcomeId), outcomeNoCoin(outcomeId)].flatMap((coin) => {
      const side = openInterestSideByCoin.get(coin);
      return side === undefined ? [] : [side];
    });

  const overlaySlot = (slot: OutcomeSlot): OutcomeSlot => {
    const noCoin = outcomeNoCoin(slot.outcomeId);
    return {
      ...slot,
      yesChance: chanceByCoin.get(slot.yesCoin),
      noChance: chanceByCoin.get(noCoin),
      // live 已到而 coin 缺席：归零（与改造前一致）；live 未到走静态投影的 undefined。
      volume24h: volumeByCoin.get(slot.yesCoin) ?? new BigNumber(0),
      noVolume24h: volumeByCoin.get(noCoin) ?? new BigNumber(0),
      // 估值 mark 与展示概率同源（SIGLA-1449）：复用 chanceByCoin 而非另起 ctx map。
      yesMarkPx: chanceByCoin.get(slot.yesCoin)?.toString(),
      noMarkPx: chanceByCoin.get(noCoin)?.toString(),
      yesOrderMidPx: mids[slot.yesCoin],
      noOrderMidPx: mids[noCoin],
    };
  };
  return base.entries.map(({ market, openInterestOutcomeIds }) => ({
    ...market,
    slots: market.slots.map(overlaySlot),
    openInterest: outcomeOpenInterest(openInterestOutcomeIds.flatMap(openInterestSidesOf)),
  }));
}

interface LiveOverlays {
  readonly byLive: WeakMap<OutcomeMarketDataDto, ReadonlyArray<OutcomeBrowseMarket>>;
}

const overlays = new WeakMap<OutcomeMetaDto, LiveOverlays>();

/**
 * meta（+ 可选 live）→ 浏览市场投影。
 *
 * 引用稳定：同一 meta 引用的静态部分全局只算一次；同一（meta, live）引用对恒返回同一数组引用；
 * live 缺席时返回静态投影本身（live 字段为 `undefined`）。
 */
export function projectOutcomeBrowseMarkets(
  meta: OutcomeMetaDto,
  live?: OutcomeMarketDataDto,
): ReadonlyArray<OutcomeBrowseMarket> {
  const base = staticProjectionOf(meta);
  if (live === undefined) return base.markets;
  let perMeta = overlays.get(meta);
  if (perMeta === undefined) {
    perMeta = { byLive: new WeakMap() };
    overlays.set(meta, perMeta);
  }
  const cached = perMeta.byLive.get(live);
  if (cached) return cached;
  const projected = overlayLive(base, live);
  perMeta.byLive.set(live, projected);
  return projected;
}
