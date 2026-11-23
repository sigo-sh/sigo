/**
 * trendingView — Trending 落地页的**页面级**领域投影（归一化投影，ADR-0009）。
 *
 * 事件流进，页面视图出。壳只做展示格式化 + 搜索过滤 + top-N 布局拆分。
 */
import BigNumber from "bignumber.js";

import type { PredictionEvent } from "../../entities/PredictionEvent";
import {
  projectPredictionCard,
  type HeadlineCardView,
  type PredictionCardView,
} from "../market/predictionCard";

/**
 * 页面规模统计（副标题四段的前三段）。
 *
 * **口径钉死 = 全部可渲染卡片**（含 headline——它也在这一页上，只是待在横幅里）。
 * ⇒ `marketCount` = 网格卡片数 + headline。**不是全站口径**：发现调用只拉 100 条，副标题紧贴网格，
 * `N markets` 自然读作「这一页里的」——三段同集合故自洽，且用户可自行清点验证。
 * 若哪天改成按**原始事件流**统计，`marketCount` 会大于眼前卡片数，成为用户可自证的谎报。
 */
export interface TrendingSummary {
  /** 累计成交额（USDC，全周期）。 */
  readonly totalVolume: BigNumber;
  /** 24h 成交量（USDC）。 */
  readonly volume24h: BigNumber;
  /** 可渲染市场数。 */
  readonly marketCount: number;
}

interface TrendingView {
  /**
   * 头条 = **精选层**里首个可渲染的 binary/multi（本页突出展示的那个横幅）；精选层挑不出来才落到
   * 成交量层。updown/game 无横幅正文变体故跳过，只进网格。两层都没有 binary/multi 时为 null。
   *
   * 🔴 **显式从精选层挑，不是靠「拼接后池序首个」自然落到**（ADR-0087 D7）：后者零代码改动很诱人，
   * 但会让头条规则**隐式耦合到网格的拼接顺序**——拼接一改头条静默变。
   * 🔴 **也不取「精选层里量最大的」**：实测那会落回 $1.34M 的 `Israel x Iran ceasefire`（正是四条腿
   * 全 100% 那张），而显式取首条落在 `Fed Decision in September?`（$1.07M、multi、5 腿、非死盘）
   * ——**官方的人工序在这一点上比按量挑更准。**
   *
   * ⚠️ `featured`（一**批**）与 `headline`（一**条**）仍是两个东西，只是不再互不相干（我们现在消费
   * Gamma 的 `featured` 了）。CONTEXT.md §headlineEvent。
   */
  readonly headline: HeadlineCardView | null;
  /**
   * 其余可渲染卡片，**精选层在前、成交量层在后**（层内各自保序）且**不含 headline**
   * （同一市场不在页面上重复出现；含 updown/game 网格卡）。
   */
  readonly cards: readonly PredictionCardView[];
  /** 无可渲染卡的事件数（主要 unsupported，含退化 binary/multi）；壳据此记日志。**两层合计**。 */
  readonly filteredCount: number;
  /** 页面规模统计；口径见 `TrendingSummary`。 */
  readonly summary: TrendingSummary;
}

/**
 * 页面的**两层**输入（ADR-0087 D6，与 `/api/prediction/v1/trending` 的返回体同构）：官方编辑精选层 +
 * 成交量层。**精选层为空数组是正常输入**（那一发降级了、或整层被 `ended` 滤空），不是异常。
 */
export interface TrendingLayers {
  readonly featured: readonly PredictionEvent[];
  readonly events: readonly PredictionEvent[];
}

/** 一层投影完的中间态（卡片流 + 该层的过滤计数与成交额）。 */
interface LayerProjection {
  readonly cards: readonly PredictionCardView[];
  readonly filteredCount: number;
  readonly totalVolume: BigNumber;
  readonly volume24h: BigNumber;
}

/** 一层事件流 → 卡片流（保序）+ 该层的过滤计数与成交额累加（统计与卡片同一次遍历 ⇒ 同集合、故自洽）。 */
function projectLayer(events: readonly PredictionEvent[]): LayerProjection {
  const cards: PredictionCardView[] = [];
  let filteredCount = 0;
  let totalVolume = new BigNumber(0);
  let volume24h = new BigNumber(0);
  for (const event of events) {
    const card = projectPredictionCard(event);
    if (!card) {
      filteredCount += 1;
      continue;
    }
    cards.push(card);
    totalVolume = totalVolume.plus(event.volume);
    volume24h = volume24h.plus(event.volume24hr);
  }
  return { cards, filteredCount, totalVolume, volume24h };
}

/** 一层里首个能上横幅的卡片（binary/multi）；updown/game **跳过继续找**，不是放弃。 */
function firstHeadline(cards: readonly PredictionCardView[]): HeadlineCardView | null {
  for (const card of cards) {
    if (card.kind !== "updown" && card.kind !== "game") return card;
  }
  return null;
}

/**
 * Trending 两层事件流 → 页面视图（挑头条 + 按 kind 分流；无可渲染卡者过滤并计数；聚合统计同口径）。
 *
 * 头条写成一个**总函数**（ADR-0087 D7）：`first(featured) ?? first(events)`——第二段不是「降级分支」，
 * 而是函数在空精选层这个**正常输入**上的定义。
 */
export function projectTrendingView(layers: TrendingLayers): TrendingView {
  const featured = projectLayer(layers.featured);
  const volumeLayer = projectLayer(layers.events);

  const headline = firstHeadline(featured.cards) ?? firstHeadline(volumeLayer.cards);
  // 网格 = 两层拼接 - 头条（层序 = 精选在前）。按 `eventId` 剔而非按引用：两层已由服务端去重，
  // 但真漏了一条重复时按引用只剔掉一处，同一个市场就会在页面上出现两次。
  const cards = [...featured.cards, ...volumeLayer.cards].filter(
    (card) => card.eventId !== headline?.eventId,
  );

  return {
    headline,
    cards,
    filteredCount: featured.filteredCount + volumeLayer.filteredCount,
    summary: {
      totalVolume: featured.totalVolume.plus(volumeLayer.totalVolume),
      volume24h: featured.volume24h.plus(volumeLayer.volume24h),
      // 🔴 口径 = **用户在这一页上能数到的卡片数**：网格那些 + 待在横幅里的头条。写成「网格 + 头条」
      // 而不是「两层可渲染数之和」，是为了让「与眼前卡片数相等」**由构造保证**——两者只在两层各出现
      // 同一个事件时分家（服务端已去重，但上面剔头条是按 `eventId` 剔的，会一次剔掉两张），
      // 而那一分家正是 PRD 点名的「用户可自证的谎报」。
      marketCount: cards.length + (headline === null ? 0 : 1),
    },
  };
}
