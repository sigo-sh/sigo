// 自动群的群键与市场绑定解析（ADR-0280 §1 §2，SIGLA-2298）：纯函数，输入是 perps / spot / outcome 三个 context 的
// 市场快照（壳经各自 `/server` 门读出后摆成 {@link GroupMarketUniverse}），输出群键与派生的群资料。
//
// HL 协议事实（以官方文档为判官）：
// - HIP-1 spot token 的 `name`「maximum 6 characters, no uniqueness constraints」——按名字合并会让任何人花一次部署费
//   挂进锚群：https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-1-native-token-standard
// - HIP-3 资产名由 deployer 自填：https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-3-builder-deployed-perpetuals
// - recurring outcome 同一 `(class, underlying, period)` 至多一个系列：
//   https://hyperliquid.gitbook.io/hyperliquid-docs/trading/contract-specifications#recurring-outcomes
//
// 绑定是粘性的（§2）：这里只算「现在会解析到哪」；落地后由持久化的绑定说了算，调用方把它作为 `override` 传进来。

/** 群资料名上限（与 `group_profile.name` 的库约束一致）。 */
const GROUP_PROFILE_NAME_MAX = 160;

/** 一个可交易市场在群聊里的身份：main-dex / HIP-3 perp coin、spot token、outcome。 */
export type GroupMarketRef =
  | { readonly kind: "perp"; readonly coin: string }
  | { readonly kind: "spot"; readonly tokenId: string }
  | { readonly kind: "outcome"; readonly outcomeId: number };

// HL coin：主 dex 裸名（`BTC` / `kPEPE`），HIP-3 带 dex 前缀（`xyz:TSLA`）。
const PERP_COIN = /^(?:[a-z0-9]{1,20}:)?[A-Za-z0-9]{1,32}$/;
// spot tokenId：部署交易的全局唯一 hash（`0x` + 32 hex）。
const SPOT_TOKEN_ID = /^0x[0-9a-f]{32}$/;
const OUTCOME_ID = /^(?:0|[1-9]\d{0,9})$/;

/** `perp:<coin>` / `spot:<tokenId>` / `outcome:<outcomeId>` → 市场引用；不合法 = null。 */
export function parseGroupMarketRef(raw: string): GroupMarketRef | null {
  const colon = raw.indexOf(":");
  if (colon < 0) return null;
  const kind = raw.slice(0, colon);
  const value = raw.slice(colon + 1);
  if (kind === "perp") return PERP_COIN.test(value) ? { kind, coin: value } : null;
  if (kind === "spot") {
    const tokenId = value.toLowerCase();
    return SPOT_TOKEN_ID.test(tokenId) ? { kind, tokenId } : null;
  }
  if (kind === "outcome") return OUTCOME_ID.test(value) ? { kind, outcomeId: Number(value) } : null;
  return null;
}

export function formatGroupMarketRef(ref: GroupMarketRef): string {
  if (ref.kind === "perp") return `perp:${ref.coin}`;
  if (ref.kind === "spot") return `spot:${ref.tokenId}`;
  return `outcome:${ref.outcomeId}`;
}

/**
 * 自动群的绑定市场 → 持仓徽章只看的 perp coin（ADR-0278 §12，SIGLA-2328）：徽章读的是 `clearinghouseState`
 * 的 perp 仓位，spot / outcome 绑定在那里没有对应仓位，丢掉；坏值丢掉，去重保序。
 */
export function groupBoundPerpCoinsOf(marketRefs: readonly string[]): string[] {
  const coins: string[] = [];
  for (const raw of marketRefs) {
    const ref = parseGroupMarketRef(raw);
    if (ref?.kind === "perp" && !coins.includes(ref.coin)) coins.push(ref.coin);
  }
  return coins;
}

/** recurring outcome 的系列身份（description 的 `class` / `underlying` / `period`）。 */
export interface GroupOutcomeSeries {
  readonly className: string;
  readonly underlying: string;
  readonly period: string;
}

/** 三个 context 的市场快照（资格 = 交易页可交易全集，`tradable` 由各 context 判）。 */
export interface GroupMarketUniverse {
  /** 主 dex 与 HIP-3 全部 perp（含已下架：锚集合只看名字，不看能否交易）。 */
  readonly perps: readonly { readonly coin: string; readonly tradable: boolean }[];
  /** `spotMeta.tokens` 全部 token（同名判定看全网）；`tradable` = 是某个在架 pair 的 base。 */
  readonly spotTokens: readonly {
    readonly tokenId: string;
    /** `spotMeta.tokens[].index`：同名独立群的名字后缀（同官方 `PUMP-26` 的写法）。 */
    readonly index: number;
    /** L1 名（协议身份）。 */
    readonly name: string;
    /** 官方前端显示名（显示名表未命中 = L1 名，ADR-0167）。 */
    readonly displayName: string;
    readonly tradable: boolean;
  }[];
  /** outcome（含 question 的各选项）；`name` = 它所属市场（question / standalone）的标题。 */
  readonly outcomes: readonly {
    readonly outcomeId: number;
    readonly questionId: number | null;
    readonly series: GroupOutcomeSeries | null;
    readonly name: string;
    readonly tradable: boolean;
  }[];
}

/** 解析结果：群键 + 由群键与元数据派生的群资料（不存，落地时快照一份进群目录）。 */
export interface ResolvedMarketGroup {
  readonly groupKey: string;
  readonly origin: "asset" | "outcome";
  readonly name: string;
  /** 默认挂 `official`；`asset:spot:*` / `asset:hip3:*` 非锚独立群不挂（ADR-0280 §6）。 */
  readonly official: boolean;
}

function clampName(name: string): string {
  return [...name].slice(0, GROUP_PROFILE_NAME_MAX).join("");
}

function splitPerpCoin(coin: string): { readonly dex: string | null; readonly symbol: string } {
  const colon = coin.indexOf(":");
  return colon < 0
    ? { dex: null, symbol: coin }
    : { dex: coin.slice(0, colon), symbol: coin.slice(colon + 1) };
}

/** 锚 = validator 主 dex 的 perp coin（含已下架：防下架后同名借壳）。 */
function anchorsOf(universe: GroupMarketUniverse): ReadonlySet<string> {
  return new Set(
    universe.perps
      .map((perp) => splitPerpCoin(perp.coin))
      .flatMap((p) => (p.dex === null ? [p.symbol] : [])),
  );
}

type AutoResolution = ResolvedMarketGroup & { readonly tradable: boolean };

function resolvePerp(coin: string, universe: GroupMarketUniverse): AutoResolution | null {
  const perp = universe.perps.find((candidate) => candidate.coin === coin);
  if (perp === undefined) return null;
  const { dex, symbol } = splitPerpCoin(coin);
  if (dex === null)
    return {
      groupKey: `asset:${symbol}`,
      origin: "asset",
      name: symbol,
      official: true,
      tradable: perp.tradable,
    };
  // HIP-3 借锚名不自动合并（等运营决定），其余按符号共群（`xyz:TSLA` 与 `para:TSLA`）。
  if (anchorsOf(universe).has(symbol))
    return {
      groupKey: `asset:hip3:${dex}:${symbol}`,
      origin: "asset",
      name: `${symbol} (${dex})`,
      official: false,
      tradable: perp.tradable,
    };
  return {
    groupKey: `asset:${symbol}`,
    origin: "asset",
    name: symbol,
    official: true,
    tradable: perp.tradable,
  };
}

function resolveSpot(tokenId: string, universe: GroupMarketUniverse): AutoResolution | null {
  const token = universe.spotTokens.find((candidate) => candidate.tokenId === tokenId);
  if (token === undefined) return null;
  const anchors = anchorsOf(universe);
  // 全网有没有第二个 token 叫这个 L1 名（按 L1 名或显示名比，防显示成同名的借壳）。
  const namesake = universe.spotTokens.some(
    (other) =>
      other.tokenId !== token.tokenId &&
      (other.name === token.name || other.displayName === token.name),
  );
  const anchored = (symbol: string): AutoResolution => ({
    groupKey: `asset:${symbol}`,
    origin: "asset",
    name: symbol,
    official: true,
    tradable: token.tradable,
  });
  // 规则 3：官方显示名表命中（显示名 ≠ L1 名）且显示名是锚 → 并入锚；否则 L1 名是锚且全网唯一 → 并入锚。
  if (token.displayName !== token.name && anchors.has(token.displayName))
    return anchored(token.displayName);
  if (anchors.has(token.name) && !namesake) return anchored(token.name);
  // 其余独立成群：名字照官方显示名；官方表没覆盖到的同名再加 index 后缀区分（同 `PUMP-26` 的写法）。
  return {
    groupKey: `asset:spot:${token.tokenId}`,
    origin: "asset",
    name:
      token.displayName === token.name && namesake
        ? `${token.name}-${token.index}`
        : token.displayName,
    official: false,
    tradable: token.tradable,
  };
}

/** recurring 系列 → 群键（ADR-0280 §1）：`outcome:recurring:<class>:<underlying>:<period>`。对账给新一期绑定时用同一份构造。 */
export function recurringSeriesGroupKey(series: GroupOutcomeSeries): string {
  return `outcome:recurring:${series.className}:${series.underlying}:${series.period}`;
}

function resolveOutcome(outcomeId: number, universe: GroupMarketUniverse): AutoResolution | null {
  const outcome = universe.outcomes.find((candidate) => candidate.outcomeId === outcomeId);
  if (outcome === undefined) return null;
  const base = { origin: "outcome" as const, official: true, tradable: outcome.tradable };
  // recurring 按系列一群（不按期）；question 的全部选项一群；其余 standalone。
  if (outcome.series !== null) {
    const { underlying, period } = outcome.series;
    return {
      ...base,
      groupKey: recurringSeriesGroupKey(outcome.series),
      name: clampName(`${underlying} · ${period}`),
    };
  }
  if (outcome.questionId !== null)
    return {
      ...base,
      groupKey: `outcome:question:${outcome.questionId}`,
      name: clampName(outcome.name),
    };
  return { ...base, groupKey: `outcome:standalone:${outcomeId}`, name: clampName(outcome.name) };
}

function autoResolve(ref: GroupMarketRef, universe: GroupMarketUniverse): AutoResolution | null {
  if (ref.kind === "perp") return resolvePerp(ref.coin, universe);
  if (ref.kind === "spot") return resolveSpot(ref.tokenId, universe);
  return resolveOutcome(ref.outcomeId, universe);
}

/** 群键的来源：`asset:*` / `outcome:*`。 */
export function groupKeyOrigin(groupKey: string): "asset" | "outcome" | null {
  if (groupKey.startsWith("asset:")) return "asset";
  if (groupKey.startsWith("outcome:")) return "outcome";
  return null;
}

/**
 * 一个市场此刻归哪个群（只用于还没有持久化绑定的市场：预览 / 首次落地）。不可交易或不在快照里 = null（没有群）。
 * `override` = 运营写过的绑定（规则 1）：群键照它，群资料仍尽量从元数据派生（派生不出就用群键本身）。
 */
export function resolveMarketGroup(
  ref: GroupMarketRef,
  universe: GroupMarketUniverse,
  override: string | null,
): ResolvedMarketGroup | null {
  const auto = autoResolve(ref, universe);
  if (auto === null || !auto.tradable) return null;
  if (override !== null && override !== auto.groupKey) {
    const origin = groupKeyOrigin(override);
    if (origin === null) return null;
    const sibling = allMarketRefs(universe)
      .map((candidate) => autoResolve(candidate, universe))
      .find((candidate) => candidate?.groupKey === override);
    return {
      groupKey: override,
      origin,
      name: sibling?.name ?? clampName(override),
      official: sibling?.official ?? true,
    };
  }
  const { tradable: _tradable, ...resolved } = auto;
  return resolved;
}

function allMarketRefs(universe: GroupMarketUniverse): GroupMarketRef[] {
  return [
    ...universe.perps.map((perp): GroupMarketRef => ({ kind: "perp", coin: perp.coin })),
    ...universe.spotTokens.map((token): GroupMarketRef => ({
      kind: "spot",
      tokenId: token.tokenId,
    })),
    ...universe.outcomes.map((outcome): GroupMarketRef => ({
      kind: "outcome",
      outcomeId: outcome.outcomeId,
    })),
  ];
}

/** 落地时要持久化的绑定：快照里此刻自动解析到 `groupKey` 的全部可交易市场（按 perp → spot → outcome、快照顺序）。 */
export function marketsBoundToGroupKey(groupKey: string, universe: GroupMarketUniverse): string[] {
  return allMarketRefs(universe).flatMap((ref) => {
    const resolved = autoResolve(ref, universe);
    return resolved !== null && resolved.tradable && resolved.groupKey === groupKey
      ? [formatGroupMarketRef(ref)]
      : [];
  });
}

/**
 * 快照里此刻可交易、且落在某个 recurring 系列群的每期市场（ADR-0280 §1「每期新市场自动绑到系列群」）。
 * 对账拿它与已落地的群键对账：系列群已存在但这一期还没有未关闭绑定的，补一条绑定（不改已有绑定）。
 */
export function recurringSeriesMarkets(
  universe: GroupMarketUniverse,
): readonly { readonly groupKey: string; readonly marketRef: string }[] {
  return universe.outcomes.flatMap((outcome) =>
    outcome.series === null || !outcome.tradable
      ? []
      : [
          {
            groupKey: recurringSeriesGroupKey(outcome.series),
            marketRef: formatGroupMarketRef({ kind: "outcome", outcomeId: outcome.outcomeId }),
          },
        ],
  );
}

/**
 * 一个绑定市场此刻在不在架（对账判据）：perp 看 `isDelisted`、spot 看是不是在架 pair 的 base、
 * outcome 只出现在快照的可交易投影里。不在快照里（已下架 / 已结算 / 已移除）与不可交易同义。
 *
 * HL 字段（官方文档为准）：
 * - perp `universe[].isDelisted`：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-perpetuals-metadata-universe-and-margin-tables
 * - spot `spotMeta.tokens` / `universe`（token 只有在架 pair 的 base 才可交易）：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/spot
 * - outcome 结算（Yes → `settleFraction`、No → `1 - settleFraction`）：https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-4-outcome-markets
 */
export function groupMarketTradable(universe: GroupMarketUniverse, marketRef: string): boolean {
  const ref = parseGroupMarketRef(marketRef);
  if (ref === null) return false;
  if (ref.kind === "perp")
    return universe.perps.some((perp) => perp.coin === ref.coin && perp.tradable);
  if (ref.kind === "spot")
    return universe.spotTokens.some((token) => token.tokenId === ref.tokenId && token.tradable);
  return universe.outcomes.some(
    (outcome) => outcome.outcomeId === ref.outcomeId && outcome.tradable,
  );
}

/**
 * 运营台「按市场查群」的候选市场（SIGLA-2345）：输入是市场引用（`perp:BTC` / `spot:<tokenId>` / `outcome:<id>`）就只查它；
 * 否则按币名精确匹配（不分大小写）——主 dex 与 HIP-3 的 perp（`BTC`、`xyz:BTC`）、L1 名或官方显示名相同的 spot token、
 * 标的相同的 recurring outcome 系列。只给候选，归哪个群、是否可交易由调用方按绑定与解析判。
 */
export function groupMarketRefsMatching(query: string, universe: GroupMarketUniverse): string[] {
  const trimmed = query.trim();
  const ref = parseGroupMarketRef(trimmed);
  if (ref !== null) return [formatGroupMarketRef(ref)];
  const ticker = trimmed.toUpperCase();
  if (ticker === "") return [];
  const refs: string[] = [];
  for (const perp of universe.perps) {
    const { symbol } = splitPerpCoin(perp.coin);
    if (symbol.toUpperCase() === ticker || perp.coin.toUpperCase() === ticker)
      refs.push(formatGroupMarketRef({ kind: "perp", coin: perp.coin }));
  }
  for (const token of universe.spotTokens)
    if (token.name.toUpperCase() === ticker || token.displayName.toUpperCase() === ticker)
      refs.push(formatGroupMarketRef({ kind: "spot", tokenId: token.tokenId }));
  for (const outcome of universe.outcomes)
    if (outcome.series !== null && outcome.series.underlying.toUpperCase() === ticker)
      refs.push(formatGroupMarketRef({ kind: "outcome", outcomeId: outcome.outcomeId }));
  return refs;
}

/** 运营台显示的市场名（SIGLA-2345）：perp = coin，spot = 官方显示名，outcome = 所属市场标题；快照里没有 = 原引用。 */
export function groupMarketLabelOf(marketRef: string, universe: GroupMarketUniverse): string {
  const ref = parseGroupMarketRef(marketRef);
  if (ref === null) return marketRef;
  if (ref.kind === "perp") return `${ref.coin} perp`;
  if (ref.kind === "spot") {
    const token = universe.spotTokens.find((candidate) => candidate.tokenId === ref.tokenId);
    return token === undefined ? marketRef : `${token.displayName} spot`;
  }
  const outcome = universe.outcomes.find((candidate) => candidate.outcomeId === ref.outcomeId);
  return outcome === undefined ? marketRef : outcome.name;
}

/** 一个群键此刻可交易、会自动解析到它的市场（虚群的「绑定市场」预览，SIGLA-2345）。 */
export function groupKeyVirtualProfile(
  groupKey: string,
  universe: GroupMarketUniverse,
): (ResolvedMarketGroup & { readonly markets: readonly string[] }) | null {
  const markets = marketsBoundToGroupKey(groupKey, universe);
  const [first] = markets;
  if (first === undefined) return null;
  const ref = parseGroupMarketRef(first);
  const resolved = ref === null ? null : resolveMarketGroup(ref, universe, null);
  if (resolved === null) return null;
  return { ...resolved, markets };
}
