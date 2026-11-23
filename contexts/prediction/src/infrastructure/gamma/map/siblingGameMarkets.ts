/**
 * siblingGameMarkets —— 足球行的 **SPREAD / TOTAL 跨 event 归组**（票 06，寻路 findings/g9）。
 *
 * 足球场次的让分 / 大小分**不在本 event 里**：上游把它们放在一个兄弟 event（`<slug>-more-markets`），
 * 靠 gamma 原生 `parentEventId` 挂回主行。BFF 因此补一发按 `parent_event_id` 的批量查询，把兄弟身上的
 * 那两档 market **合并进主行的 `markets`** —— 主线选取（`selectGameOddsMarket`）、三档赔率格、线格式
 * **零改动**，它们只看「这一行的 `markets` 里有没有这两档」。
 *
 * 🔴 **两条取数路径共用本文件的 `joinSiblingGameMarkets`**（票 13）：浏览面（`fetchFacetSurface` 的
 * 工作集）与**详情页**（`fetchEventBySlug` 的单 event）都要补这一发。判断/合并是纯函数、那一发 I/O 也
 * 收在这里同一个出口 —— ⛔ 别在各自的管道里各发各的：两处发请求就是两套超时 / 失败降级 / 参名口径，
 * 而**两面的 `markets` 必须逐条相同**正是本期「行卡上点得到的每一格在详情页都找得到」那条环闭合不变式
 * 的全部前提（PRD H2 / `projectGameDetail` 的 docblock）。
 *
 * 🔴 **只有足球需要它，且足球内部也不普遍**（findings/g9 §3/§4 实测）：CS2 兄弟 event 数 0、MLB 有兄弟但
 * 白名单档 0（它们的 spread/total 全在自己的 `markets` 里）；mls 19 个 moneyline 主行里只有 1 个带兄弟盘、
 * ucl 12/12 都带。∴ 触发判据只能是**数据判据**「本行渲得出 game 卡 && 自身没有白名单 spread/total」，
 * ⛔ 不引联赛白名单——自带三档的项目天然不入批，而联赛名单每个赛季都会漂。
 */
import { GAME_LINE_MARKET_TYPES } from "../../../domain/calculators/game/gameOdds";
import { projectPredictionCard } from "../../../domain/calculators/market/predictionCard";
import { GAME_MONEYLINE_MARKET_TYPE } from "../../../domain/entities/PredictionMarket";
import type { GammaQueryParams } from "../client/gammaQuery";
import {
  fetchEventsByKeyset,
  GAMMA_PAGE_SIZE,
  type KeysetFetchOptions,
} from "../fetch/fetchEventsByKeyset";
import type { GammaEventDto, GammaMarketDto } from "./gammaDto";
import { mapGammaEvent } from "./mapGammaEvent";

/** 这条 market 是不是 SPREAD/TOTAL 两列填得进去的档（白名单外一律不算——`sportsMarketType` 是开放集）。 */
function isLineMarket(market: GammaMarketDto): boolean {
  return market.sportsMarketType != null && GAME_LINE_MARKET_TYPES.has(market.sportsMarketType);
}

/**
 * 这个 DTO 复原出来**画得出 game 行**吗。
 *
 * 🔴 走真的 `mapGammaEvent` + `projectPredictionCard`、不在这里重写一套「像不像赛盘」的判据：
 * findings/g8 已经实测过「长得像 game 盘」的三个信号（`games` tag / `teams` 恰 2 队 / `sportsMarketType`
 * 全非 null）在**兄弟衍生 event 上全为真**——抄一份近似判据等于给不变式配一把和被测对象不同的尺子。
 */
function rendersGameRow(dto: GammaEventDto): boolean {
  const event = mapGammaEvent(dto);
  return event !== null && projectPredictionCard(event)?.kind === "game";
}

/**
 * 该行要不要去兄弟 event 取那两列（票面的「有 ML && 自身无白名单 spread/total」）。
 *
 * 判据比票面**严一档**：「有 moneyline」之后再要求「**真的画得出 game 行**」。理由是合并会把 `kind` 从
 * `multi` 推到 `unsupported`（见 `mergeSiblingLines`）——只有走 game 卡那条**不逐腿渲染**的行才吃得住这个
 * 翻转，而「有一条 moneyline 档」对**兄弟衍生 event 的单腿**同样成立（`isMoneyline` 对 Yes/No 腿恒真，
 * 票 04 的坑）。
 *
 * 🔴 **三道判据按代价排序，实体构建放最后**：本函数跑在**每个 facet 面每次请求的每一行**上（脊柱的
 * `loadWorkingSet`），而 `rendersGameRow` 要建一整个 `PredictionEvent`（每条 market 三次 `JSON.parse`）+
 * 投一次卡。前两道都是常数级字段判断，且普通预测盘（politics/crypto/weather…）在**第一道**就出局——
 * ⚠️ 「自身没有 spread/total」那道**对普通盘恒真**，单独放前面等于没有闸。
 *
 * ⚠️ **缺口写明：只补「两列都没有」的行**（票面口径）。只缺 TOTAL（自身有 spreads）那种行今天不去补，
 * 那一列照旧印 `—` —— 与本票之前的现状一致，不是回归。实测足球是两列全缺、MLB/网球/电竞两列自带，
 * 「只缺一列」的形态一条都没量到（findings/g9 §3）⇒ 不为没量到的形态写分列合并。
 */
export function needsSiblingLines(dto: GammaEventDto): boolean {
  const markets = dto.markets ?? [];
  if (!markets.some((m) => m.sportsMarketType === GAME_MONEYLINE_MARKET_TYPE)) return false;
  if (markets.some(isLineMarket)) return false;
  return rendersGameRow(dto);
}

/**
 * 那一发批量查询的参数（`/events/keyset`）。
 *
 * ⚠️ **两条实测出来的上游怪癖**（findings/g9 §2，写错都不报错）：
 * - `parent_event_id` 只认**重复参**（`GammaQueryParams` 的数组值就是重复传）；逗号串 `A,B,C` 直接 **422**。
 * - 参名严格但**写错不报错**：驼峰 `gameId=<n>` 被**静默忽略**，回 100 条无关行（不是 400、不是空集）。
 *   ∴ 这里的参名一个字母都不许凭印象改。
 */
export function siblingQueryParams(parentIds: readonly string[]): GammaQueryParams {
  return { parent_event_id: parentIds, include_children: true };
}

/** 某个主行收到的兄弟供货（合并被否决时要能原路退回，故记着来源 event id）。 */
interface SiblingContribution {
  readonly eventId: string;
  readonly markets: readonly GammaMarketDto[];
}

/**
 * 把兄弟 event 的 SPREAD/TOTAL 档合并进主行，并**删掉被吸收方自己那一行**。
 *
 * `siblings` = 那一发批量查询回的全部行（**含被查的父行本身**——它们 `parentEventId` 为空，天然不参与配对）。
 *
 * 🔴 **不变式两半，任一不成立就整段不合并**（同票 05 白名单裁剪的教训：只比一头挡不住少画卡）：
 * - **合并前**这一行必须已经画得出 game 行（`needsSiblingLines` 那道 gate）——合并会把 `kind` 从 `multi`
 *   推到 `unsupported`（spread/total 两侧是队名 / Over-Under ⇒ `isYesNo=false`），而 `binary`/`multi` 是
 *   **逐腿渲染**的卡，翻成 `unsupported` 就整张消失。
 * - **合并后**必须仍然画得出 game 行。今天这一半恒成立（`projectGameCard` 排在 `switch (event.kind)`
 *   **之前**，gate 只看 `games` tag + 决胜盘 ⇒ `kind` 变成 `unsupported` 不影响出卡，findings/g9 §5 实测），
 *   但**「今天翻不了」不等于闸没用**：它挡的是「合并进来的档把决胜盘选取带歪」这类明天才会有的形态。
 *
 * **被吸收方不重复出行**：兄弟 event 也可能被同 tag 的窄查询捞进工作集（ucl 档 top-100 里 75 行是派生子行）
 * ⇒ 真的合并成功了就把它从行里删掉，否则同一场比赛的档会在页面上出现两次。合并被否决时**不删**
 * （宁可多一行，不可静默吞掉一行）。
 */
export function mergeSiblingLines(
  dtos: readonly GammaEventDto[],
  siblings: readonly GammaEventDto[],
): readonly GammaEventDto[] {
  const byParent = new Map<string, SiblingContribution[]>();
  for (const sibling of siblings) {
    if (sibling.parentEventId == null) continue;
    const markets = (sibling.markets ?? []).filter(isLineMarket);
    if (markets.length === 0) continue;
    const parentId = String(sibling.parentEventId);
    const contributions = byParent.get(parentId) ?? [];
    contributions.push({ eventId: sibling.id, markets });
    byParent.set(parentId, contributions);
  }
  if (byParent.size === 0) return dtos;

  const absorbed = new Set<string>();
  const merged = dtos.map((dto) => {
    const contributions = byParent.get(dto.id);
    if (contributions === undefined) return dto;
    const candidate: GammaEventDto = {
      ...dto,
      markets: [...(dto.markets ?? []), ...contributions.flatMap((c) => c.markets)],
    };
    // 不变式下半：合并后仍要画得出 game 行，否则整段退回（多缺两列不是故障，卡片消失才是）。
    if (!rendersGameRow(candidate)) return dto;
    for (const contribution of contributions) absorbed.add(contribution.eventId);
    return candidate;
  });
  return absorbed.size === 0 ? merged : merged.filter((dto) => !absorbed.has(dto.id));
}

/**
 * 足球行的 **SPREAD / TOTAL 跨 event 归组**（票 06）—— 那**第二发**上游：批量按 `parent_event_id` 把兄弟
 * event 拉回来，合并进主行的 `markets`（判据与合并规则见上面那几个纯函数）。
 *
 * **两条取数路径共用它**（票 13）：
 * - **浏览面**：`fetchFacetSurface` 取回工作集之后、映射之前，整批行一发查完；
 * - **详情页**：`fetchEventBySlug` 拿到那一个 event 之后，单行一发。
 *
 * **没有一行需要 ⇒ 零额外请求**：普通预测盘、以及 spread/total 本就在自己 `markets` 里的项目
 * （MLB / 网球 / 电竞）全部走这一支 —— 触发的只有足球那种「有决胜盘、两列却是空的」行。
 *
 * 走 `keyset` 翻到底而不是单页：一个主行实测挂 6~7 个兄弟（findings/g9 §4），20 行网格撞得到单页 100 的顶。
 *
 * ⚠️ **代价记账（2026-08-06 实测，`?facet=ucl` 这种全是足球的档最坏）**：20 行网格 9 个 needy 主行 ⇒ 这一发
 * 回 63 行 / **3.44 MB**（网格自己那发 1.49 MB）⇒ 该页上游字节 ~2.3×，请求数 1 → 2。这是**上游侧**的量：
 * 兄弟身上只有白名单两档并回主行，下发给壳的线格式仍照票 05 裁。足球以外的档 needy 恒 0 ⇒ 一个字节不多。
 * 详情页那条一次只查一个父行（实测回 7 行），且**只有足球详情页发得出来**。
 *
 * 🔴 **失败降级、不抛**：这一发补的是两列赔率格，缺了就是今天线上的样子（该列印 `—`，票 G3 的既有降级），
 * 而抛会把「多两列」变成整个 sports 网格 / 整个详情页的新 502 源 —— 何况这一发的响应就是上面那个量级、
 * 超时概率不低。warn 每请求至多一条（不是每 event 一条）。
 * ⚠️ 调用方已取消（`signal.aborted`）时照旧抛：那不是「上游给不出兄弟盘」，吞掉只会让取消变静默。
 *
 * ⚠️ **两条路径的 warn 落点不同，详情页那条今天没人收**：浏览面这一条落 Worker ops 日志，而详情页跑在
 * 浏览器里 ⇒ 只到用户自己的 devtools。∴ 「上游改参名 / 持续 422」这类**系统性**失效在详情页侧是
 * **零服务端信号**的，表现为每个足球详情页安静地只剩 MONEYLINE 组——正是环闭合不变式要防的那种静默错内容。
 * 本票不接客户端错误上报（本仓今天也没有这条通道），写在这里是为了别让「有 warn」被当成「有观测」。
 */
export async function joinSiblingGameMarkets(
  dtos: readonly GammaEventDto[],
  options: KeysetFetchOptions = {},
): Promise<readonly GammaEventDto[]> {
  const needy = dtos.filter(needsSiblingLines);
  if (needy.length === 0) return dtos;
  try {
    const siblings = await fetchEventsByKeyset(
      siblingQueryParams(needy.map((dto) => dto.id)),
      GAMMA_PAGE_SIZE,
      options,
    );
    return mergeSiblingLines(dtos, siblings);
  } catch (error) {
    if (options.signal?.aborted === true) throw error;
    console.warn(
      `[siblingGameMarkets] sibling odds join failed for ${needy.length} game row(s); serving them without SPREAD/TOTAL`,
      error,
    );
    return dtos;
  }
}
