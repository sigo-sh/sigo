/**
 * gameOdds —— 行式赛事卡三档赔率格的**档映射表 + 主线选取**（PRD B1/C1/C2，票 03）。
 *
 * 三档（MONEYLINE / SPREAD / TOTAL）是**同一个 event 的兄弟 market**，靠 `market.sportsMarketType` 硬判。
 * 该值是**开放集**（上游随时冒新档：`nrfi` / `baseball_team_first_five_*` / `round_handicap_game_1` …）
 * ⇒ 只认**六值白名单**，白名单外一律不进任何一列。
 *
 * 🔴 **主线选取是 domain 的纯函数、不是「服务端排好序、壳取数组首条」**（PRD C2）：数组序即主线是一条
 * 没有编译期闸的隐式契约——上游哪天换个排序，卡上就静默换线，没有任何红灯。实测数据里
 * `competitive` 最高的那条本来就常常不是数组首条（`mlb-laa-bal-2026-08-06` 的 `totals`）。
 */
import { GAME_MONEYLINE_MARKET_TYPE, type PredictionMarket } from "../../entities/PredictionMarket";

/**
 * 三档的稳定 key —— **行卡的三列与详情页的三组是同一套档**（PRD B1 / H1），故 key 只有这一份：
 * 壳两处照它取同一份档名词表（`Moneyline` / `Spread` / `Total`），行卡点哪一档、详情页就认哪个名。
 *
 * ⛔ 不是 `sportsMarketType` 本身——那是**上游的开放集**（一档对多值：`spreads` / `tennis_set_handicap`
 * / `map_handicap` 全归 SPREAD），映射表就是下面那两条 `*_MARKET_TYPES`。
 */
export type GameOddsTier = "moneyline" | "spread" | "total";

/**
 * SPREAD 列**按项目**填的档（findings/r4 §1 的判据表，按优先级排）：常规球类 `spreads`、
 * 网球盘让分 `tennis_set_handicap`、电竞 map 让分 `map_handicap`（电竞实测 `spreads` 0 条）。
 */
export const GAME_SPREAD_MARKET_TYPES = ["spreads", "tennis_set_handicap", "map_handicap"] as const;

/** TOTAL 列按项目填的档：常规球类 / 电竞 `totals`、网球全场总局数 `tennis_match_totals`。 */
export const GAME_TOTAL_MARKET_TYPES = ["totals", "tennis_match_totals"] as const;

/**
 * **SPREAD ∪ TOTAL**（四值）—— 「靠兄弟 event 才补得齐的那两列」（票 06 的跨 event 归组用两次：判这一行
 * 要不要去兄弟那儿取档、以及兄弟身上哪几条 market 值得并回来）。
 *
 * ⛔ **兄弟身上的 moneyline 一条都不许并回来**（∴ 这个集合不含 MONEYLINE，与下面那个六值并集是两件事）：
 * 三向盘的两队是靠**多条 moneyline 腿**按名配对出来的（`selectMoneylineSides`），并进一批别的 event 的腿
 * 就是给配对算法喂脏数据。
 */
export const GAME_LINE_MARKET_TYPES: ReadonlySet<string> = new Set<string>([
  ...GAME_SPREAD_MARKET_TYPES,
  ...GAME_TOTAL_MARKET_TYPES,
]);

/**
 * 行上**渲得出来的全部档** = 三列清单的并集（六值 = MONEYLINE + 上面那四值），线格式据此裁 `markets` 段（票 05）。
 *
 * 🔴 **单一真相源，不许另抄一份**：`sportsMarketType` 是**开放集**——实测单页 472 条 market 出 27 个
 * 不同值，而白名单只覆盖 74 条（findings/g8 §2），上游随时冒新档（`nrfi` / `total_corners` /
 * `baseball_team_first_five_*` …）。失效方向因此是**只少不多**：新档不在名单里 ⇒ 它既不进任何一列、
 * 也不上线格式，症状是「行上少一档」而不是错档；两份清单则会变成「投影要读、线格式已裁掉」的静默漏发。
 * 新增一档只改上面两条 `*_MARKET_TYPES`（MONEYLINE 那档在 `PredictionMarket`），本集合自动跟上。
 */
export const GAME_ODDS_MARKET_TYPES: ReadonlySet<string> = new Set<string>([
  GAME_MONEYLINE_MARKET_TYPE,
  ...GAME_LINE_MARKET_TYPES,
]);

/**
 * 一条 SPREAD 候选**渲得出来吗**：有线值 + 恰两侧（格上 / 行上印的就是「两侧队名 + 线值」）。
 *
 * 🔴 **两条投影路径共用这一份**（PRD H2）：行卡选主线与详情页列全部候选**必须落在同一个候选集**上，
 * 而候选集 = `sportsMarketType` 过滤 **+ 这个谓词**。谓词各写各的（一处 `length === 2`、一处只查
 * 前两项在不在），上游哪天发一条三 token 的让分盘，两处就会停在不同的档上——症状正是「行卡点的那一格
 * 在详情页里根本没有」，与共用 `selectGameOddsCandidates` 想防的是同一件事。
 */
export function isRenderableSpreadMarket(market: PredictionMarket): boolean {
  return market.line !== null && market.tokens.length === 2;
}

/** 一条 TOTAL 候选渲得出来吗：有线值 + 两侧按 label 定位得到 `Over`/`Under`（同上，两处共用）。 */
export function isRenderableTotalMarket(market: PredictionMarket): boolean {
  return market.line !== null && market.overToken !== null && market.underToken !== null;
}

/** 平局腿的腿名形态（实测统一为 `Draw (A vs. B)`）——判据按**结构**，不按联赛白名单。 */
const DRAW_TITLE = /^Draw\b/;

/**
 * 这条 moneyline 腿是不是**平局腿**（三向盘，票 04）。卡片侧拿它挑平局按钮、详情侧拿它把平局行
 * 排到两队中间（PRD H7）——**判据只有这一份**，两处各写一个正则就会在上游改串那天只红一半。
 */
export function isDrawLeg(market: PredictionMarket): boolean {
  return DRAW_TITLE.test(market.groupItemTitle ?? "");
}

/**
 * 决胜盘的**上游形态**——卡片与详情页都要先答这一问，∴ 只有这一份判据：
 *
 * - `two-way`（NFL / 电竞 / 网球 / MLB 实测全是）：一条 `moneyline` market，两侧 label 就是队名。
 * - `three-way`（足球）：**每支一条 Yes/No 腿**（同为 `moneyline`），腿名在 `groupItemTitle`。
 * - `none`：一条 Yes/No 腿说明不了这是一场比赛（`games` tag 也挂在兄弟衍生 event 上，「长得像 game 盘」
 *   的三个信号在它们身上全为真）⇒ **多腿**才当成一场比赛的胜负盘集合，单腿回落通用 binary/multi。
 *
 * 🔴 Yes/No 腿也满足 `isMoneyline`（`sportsMarketType` 对且恰 2 token）——「取第一条 moneyline」在足球上
 * 取到的是**一条腿**。这个坑已复发多次（方卡两侧印 Yes/No、详情页只印 1 行丢掉 Draw 与客队），两处各写
 * 一份形态判据就是让它下次只修好一半。
 */
export type MoneylineShape =
  | { readonly kind: "two-way"; readonly market: PredictionMarket }
  | { readonly kind: "three-way"; readonly legs: readonly PredictionMarket[] }
  | { readonly kind: "none" };

export function detectMoneylineShape(markets: readonly PredictionMarket[]): MoneylineShape {
  const moneylines = markets.filter((m) => m.isMoneyline);
  const twoWay = moneylines.find((m) => !m.isYesNo);
  if (twoWay) return { kind: "two-way", market: twoWay };
  if (moneylines.length < 2) return { kind: "none" };
  return { kind: "three-way", legs: moneylines };
}

/**
 * 一列的主线 market：按白名单**顺序**取第一个**有可渲染候选**的档，再在该档内选主线。
 *
 * ⚠️ **不跨档混选**——候选集的定义是「同 event **同** `sportsMarketType`」（PRD C1）：`competitive`
 * 是档内可比的标量，把 `spreads` 与 `map_handicap` 混进一组等于拿两把尺子量。
 * 一条都没有（该项目没这一档 / 整档被上游撤了）→ null，壳那一列印 `—` 且不是链接。
 *
 * 🔴 **`isRenderable` 在选主线之前过一遍、不是选完再判**：否则「comp 最高那条恰好缺线值」会让整列
 * 塌成 `—`，而同档还躺着能印的候选。渲染不出来的候选本来就不该参与「印哪一条」的评选。
 */
export function selectGameOddsMarket(
  markets: readonly PredictionMarket[],
  types: readonly string[],
  isRenderable: (market: PredictionMarket) => boolean,
): PredictionMarket | null {
  return selectMainLine(selectGameOddsCandidates(markets, types, isRenderable));
}

/**
 * 一档的**全部候选线**：按白名单顺序取第一个有可渲染候选的档，返回该档的全部可渲染 market
 * （详情页要逐条列出来，PRD H1）。
 *
 * 🔴 **与 `selectGameOddsMarket` 共用这一份**（后者 = 本函数 + `selectMainLine`）：行卡印主线、详情页
 * 印全部候选，两处的候选集**必须逐条相同**——否则详情页的「主线置顶」置的是另一个集合里的顶，
 * 同一场比赛两个面印不同的线（PRD H2）。
 */
export function selectGameOddsCandidates(
  markets: readonly PredictionMarket[],
  types: readonly string[],
  isRenderable: (market: PredictionMarket) => boolean,
): readonly PredictionMarket[] {
  for (const type of types) {
    const candidates = markets.filter(
      (market) => market.sportsMarketType === type && isRenderable(market),
    );
    if (candidates.length > 0) return candidates;
  }
  return [];
}

/**
 * 主线 = 候选里按 **`competitive` 降序 → `volumeNum` 降序 → `liquidityNum` 降序**取首条（PRD C1）。
 *
 * **三级键缺一不可**：已完赛时同 event 全部候选的 `competitive` 完全相同（findings/r3 实测 NBA 31/31
 * 打平，此时官网按 `volumeNum` 排），常规未完赛页面也有 19% 的候选组 `competitive` 全等 ⇒ tie-break
 * **必须显式写死**，靠数组序等于把「主线」交给上游的排序实现。三键全平才回落数组序（`sort` 稳定）。
 *
 * 缺失的键在实体里已归一成 0（`safeBN`）⇒ 「该键缺失」与「该键垫底」在这里是同一件事，正是我们要的
 * 退化语义：整组都缺 `competitive` 就自动退到 `volumeNum` 降序。
 *
 * live 期间跟着值跳变**照实换线、不抑制**（PRD C3）：官网自己 24 分钟换 13 次，冻结只会让我们印的
 * 与官网不一致；换侧靠让分格「队短名 + 带符号线值」自明。
 */
export function selectMainLine(candidates: readonly PredictionMarket[]): PredictionMarket | null {
  // 复制再排：投影会对同一份 `markets` 连跑三列，就地排序会把调用方的数组顺序改掉。
  return [...candidates].sort(compareMainLine)[0] ?? null;
}

/**
 * 降序比较器（`comparedTo` 在 safeBN 归一后的 BigNumber 上恒非 null，`?? 0` 仅为满足类型）。
 *
 * 整组 `mainLineRank` 缺席（非赛盘）⇒ 三键并列垫底：本函数的候选集恒来自 `selectGameOddsMarket`
 * 的按 `sportsMarketType` 过滤，理论上不会走到这一支，但**并列**是这里唯一说得通的兜底
 * （回落数组序，同三键全平那一支）。
 */
function compareMainLine(a: PredictionMarket, b: PredictionMarket): number {
  const left = a.mainLineRank;
  const right = b.mainLineRank;
  if (left === null || right === null) return 0;
  const byCompetitive = right.competitive.comparedTo(left.competitive) ?? 0;
  if (byCompetitive !== 0) return byCompetitive;
  const byVolume = right.volume.comparedTo(left.volume) ?? 0;
  if (byVolume !== 0) return byVolume;
  return right.liquidity.comparedTo(left.liquidity) ?? 0;
}
