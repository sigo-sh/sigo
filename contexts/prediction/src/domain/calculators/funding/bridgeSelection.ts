/**
 * bridgeSelection — 「钱从哪条链的哪个币过桥」这个意图的**归一化**（见 CONTEXT.md §Bridge Selection）。
 *
 * **两个方向共用一份规则**：充值是「从哪条链打哪个币**进来**」、提现是「**收到**哪条链的哪个币」——
 * 同一张 `/supported-assets` 表、同一条「(币,链) 必须真实存在」不变量、同样两组分组语义
 * （「支持当前币」/「会换掉当前币」）⇒ `deposit` 前缀是历史命名，不是差异（ADR-0082 决策 16）。
 * 提现侧只是喂进来的资产表被收窄成 EVM-only，规则一字不改。
 *
 * 🔴 **不变量**：输出的 (token, chain) **恒对应 `/supported-assets` 里真实存在的一行**。
 * 用户在两个选择器里的任何一次点击都要先过这里再落 state ⇒ 屏幕上永远不会出现一个「打过去收不到」
 * 的组合（PRD user story 11）。
 *
 * **为什么是领域规则、不是渲染细节**（ADR-0081 决策 5）：这是一条 137 × 13 组合空间上的分派逻辑。
 * 写在渲染层就会随着「又多一个面要用」而复制出第二份——「Up/Down ≠ Yes/No」那类同一分派散在多处、
 * 在本 context **复发过三次**的老病。壳只调不写。
 *
 * ⚠️ **选币不改收款地址**：地址只由链的**地址族**决定（§Bridge Address），币只是筛选器。
 *
 * React-free（domain 层铁律）、零 I/O ⇒ 可脱 React 单测。
 */
import type { SupportedChain } from "../../entities/SupportedAsset";

/** 一个合法的「(币, 链)」二元组。 */
export interface BridgeSelection {
  /** 资产 symbol（`/supported-assets` 原文，大小写照抄）。 */
  readonly symbol: string;
  /** 链 id（**字符串**，见 `SupportedAsset` 文件头）。 */
  readonly chainId: string;
}

/**
 * 用户刚动了哪一个轴。**两个轴的回退方向不同**（改币优先保币、改链优先保链），
 * 所以必须知道是哪一边动的——只传「新的二元组」是无法区分的。
 */
export type BridgeSelectionChange =
  | { readonly kind: "token"; readonly symbol: string }
  | { readonly kind: "chain"; readonly chainId: string };

export interface ReconcileBridgeSelectionInput {
  /** 资产全集，**按响应顺序**（「第一条」是规则的一部分，别先排序）。 */
  readonly chains: readonly SupportedChain[];
  /** 当前意图；`null` = 还没选过 ⇒ 走默认值。 */
  readonly current: BridgeSelection | null;
  /** 本次用户动作；省略 = 只做再归一化（如资产表刷新后校正一次）。 */
  readonly change?: BridgeSelectionChange;
}

/**
 * 用户还在填的那张表：两个轴各自可以是「还没选」。
 *
 * **为什么提现侧需要这个形态而充值侧不需要**：充值一开窗就该显示一个可用的收款地址 ⇒ 必须有默认
 * 二元组；提现是**钱往外走**，去向必须由用户主动决定，不能被一个默认值替他决定
 * （ADR-0082 user story 26）。
 */
export interface BridgeSelectionDraft {
  readonly symbol: string | null;
  readonly chainId: string | null;
}

/**
 * 部分填写态下的归一化：**两个轴都选了才有不变量可言**，故此时委托给 `reconcileBridgeSelection`；
 * 只选了一个轴时原样保留（一个孤零零的币或链不可能构成非法组合）。
 *
 * ⚠️ **不复制第二份规则**——「该链收不收该币」「改哪个轴优先保哪个」全在下面那个函数里，
 * 本函数只负责「还没填完」这一层。
 */
export function reconcileBridgeSelectionDraft({
  chains,
  current,
  change,
}: {
  readonly chains: readonly SupportedChain[];
  readonly current: BridgeSelectionDraft;
  readonly change: BridgeSelectionChange;
}): BridgeSelectionDraft {
  const next: BridgeSelectionDraft =
    change.kind === "token"
      ? { symbol: change.symbol, chainId: current.chainId }
      : { symbol: current.symbol, chainId: change.chainId };

  if (next.symbol === null || next.chainId === null) return next;
  // 两轴齐了 ⇒ 交给不变量的唯一守卫（改币跳链 / 改链换币都在它里面）。
  return (
    reconcileBridgeSelection({
      chains,
      current: { symbol: next.symbol, chainId: next.chainId },
      change,
    }) ?? next
  );
}

/** 默认币：最常见的入金资产（实测跨 11 条链，覆盖面最广）。 */
const PREFERRED_SYMBOL = "USDC";

/**
 * 只留 **EVM 族**的链（提现目的地，ADR-0082 决策 7）。
 *
 * 🔴 **不是洁癖，是那条「收款地址由用户手填、填错不可逆」的直接后果**：EVM 有 `isAddress` +
 * EIP-55 能在提交前拦住手滑，而 Solana / Tron / Bitcoin 各要一套校验器；更要命的是
 * **「Use connected」那道防手滑主闸在非 EVM 上根本不成立**——用户连的钱包不是那些链的地址。
 * ⇒ 非 EVM 链**不列、不画灰项**（画成灰项等于承诺「以后会有」）。
 *
 * 充值侧**不过**这个筛子：那边地址是我们给的，四个族都安全。
 */
export function evmBridgeChains(chains: readonly SupportedChain[]): readonly SupportedChain[] {
  return chains.filter((chain) => chain.family === "evm");
}

/**
 * 这条链收不收这个币。**壳的链列表分组也调它**——「这个币在这条链上吗」是领域判据，
 * 在组件里手写一份等于把不变量的判据复制成两份（CONTEXT.md §Bridge Selection 的 _Avoid_ 首条）。
 */
export function chainAcceptsSymbol(chain: SupportedChain, symbol: string): boolean {
  return chain.assets.some((asset) => asset.symbol === symbol);
}

const accepts = chainAcceptsSymbol;

/** 锁定链、修币：该链收 USDC 就用 USDC，否则取该链**响应顺序第一个**资产。 */
function normalizeOnChain(chain: SupportedChain): BridgeSelection | null {
  const picked = chain.assets.find((a) => a.symbol === PREFERRED_SYMBOL) ?? chain.assets[0];
  return picked === undefined ? null : { symbol: picked.symbol, chainId: chain.chainId };
}

/**
 * 把一个任意的 (币, 链) 意图归一化成**保证合法**的一组。空资产表 → `null`
 * （**不编造**一个默认组合——让人对着一个猜出来的地址打钱是这个功能最贵的失败模式）。
 */
export function reconcileBridgeSelection({
  chains,
  current,
  change,
}: ReconcileBridgeSelectionInput): BridgeSelection | null {
  const first = chains[0];
  if (first === undefined) return null;

  const wantedSymbol =
    change?.kind === "token" ? change.symbol : (current?.symbol ?? PREFERRED_SYMBOL);
  const wantedChainId =
    change?.kind === "chain" ? change.chainId : (current?.chainId ?? first.chainId);
  // 链先落地：认不出的 chainId 退首条（**不是**报错——上游随时可能下架一条链）。
  const chain = chains.find((c) => c.chainId === wantedChainId) ?? first;

  // 改币：币优先。当前链不收它就跳到收它的第一条链（PRD「选 BTC 自动跳 Bitcoin」即此支）。
  if (change?.kind === "token" && !accepts(chain, wantedSymbol)) {
    const host = chains.find((c) => accepts(c, wantedSymbol));
    // 全集里没有这个币（上游下架 / 传了脏值）⇒ 不接受它，链不动、币按链规则回退。
    return host === undefined
      ? normalizeOnChain(chain)
      : { symbol: wantedSymbol, chainId: host.chainId };
  }

  // 其余情形（改链 / 默认值 / 再归一化）：链优先，币让位。
  return accepts(chain, wantedSymbol)
    ? { symbol: wantedSymbol, chainId: chain.chainId }
    : normalizeOnChain(chain);
}
