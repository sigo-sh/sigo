/**
 * SpotTokenDirectory —— spot **拓扑反查**索引（ADR-0129 决策 1 的同族）。
 *
 * `SpotUsdcMarketIndex` 管的是「这个 token 折多少 USDC」，本 VO 管的是另一半：
 * 「这个 token 的 USDC 市场 / 任一市场 / token 元数据 / 最小单位精度是什么」。两者都只由
 * **拓扑**（spot meta 快照）建，字段里没有任何价格，故只在 meta 快照换身份时重建。
 *
 * 存在的理由是把 `markets.find(...)` / `tokens.find(...)` 这类线性扫描从调用点消掉：
 * 余额列表按行调，行数 × 市场数就是 O(balance × market)——`useSpotBalances` 的 `getMarkPx` /
 * `hasSpotMarket` / `getContract` / `getTokenMetadata` 四条路径原本都长这样。
 *
 * 🔴 **保持「数组序第一个」语义**：原实现用 `find`，撞到同一 token 配多个市场时取数组里的第一条。
 * 建索引时只在 key 未占用才写入，以保证与旧行为逐字一致（同 token 多 quote 在 HL 是常态）。
 *
 * 只收结构性拓扑字段、不 import `SpotMarket` / `SpotTokenMetadata`：后者住 infrastructure，
 * domain 不能依赖它。泛型让查询把**原对象**原样交回（消费方要的是 `SpotMarket` 本身）。
 */
import { USDC_SPOT_TOKEN } from "./valuation/SpotUsdcValuation";

/** HL spot 结算 quote 的 coin 名。 */
const USDC_QUOTE = "USDC";

/** 建市场反查只需这几个字段；`SpotMarket` 结构性满足（`contractAddress` 是它的 getter）。 */
export interface SpotMarketDirectoryRow {
  readonly tokenIdx: number;
  readonly quote: string;
  readonly wsCoin: string;
  readonly contractAddress: string | null;
}

/** 建 token 反查只需这几个字段；`SpotTokenMetadata` 结构性满足。 */
export interface SpotTokenDirectoryRow {
  readonly index: number;
  /** L1 名（spotMeta token 名，链上唯一）。 */
  readonly name: string;
  /** Spot Token Display Name（ADR-0167）。 */
  readonly displayName: string;
  readonly weiDecimals: number;
  readonly isHyperEvmNative: boolean;
}

export class SpotTokenDirectory<M extends SpotMarketDirectoryRow, T extends SpotTokenDirectoryRow> {
  /** HyperEVM 原生 gas token（即 HYPE）；由 finalized metadata 定位，不靠字符串判别。 */
  readonly hyperEvmGasToken: T | undefined;

  private readonly usdcMarketByToken = new Map<number, M>();
  private readonly marketByToken = new Map<number, M>();
  private readonly tokenByIndex = new Map<number, T>();
  private readonly tokenByName = new Map<string, T>();

  constructor(markets: Iterable<M>, tokens: Iterable<T>) {
    for (const market of markets) {
      if (!this.marketByToken.has(market.tokenIdx)) this.marketByToken.set(market.tokenIdx, market);
      if (market.quote !== USDC_QUOTE) continue;
      if (!this.usdcMarketByToken.has(market.tokenIdx)) {
        this.usdcMarketByToken.set(market.tokenIdx, market);
      }
    }
    let gasToken: T | undefined;
    for (const token of tokens) {
      if (!this.tokenByIndex.has(token.index)) this.tokenByIndex.set(token.index, token);
      if (!this.tokenByName.has(token.name)) this.tokenByName.set(token.name, token);
      if (gasToken === undefined && token.isHyperEvmNative) gasToken = token;
    }
    this.hyperEvmGasToken = gasToken;
  }

  /** 该 token 的 BASE/USDC 市场（数组序第一条）；无直报价市场时 undefined。 */
  usdcMarketFor(token: number): M | undefined {
    return this.usdcMarketByToken.get(token);
  }

  /** 该 token 是否有 BASE/USDC 市场。 */
  hasUsdcMarket(token: number): boolean {
    return this.usdcMarketByToken.has(token);
  }

  /** 该 token 的任一市场（数组序第一条）；Contract 是 token 级属性，任一 pair 即可取到。 */
  marketFor(token: number): M | undefined {
    return this.marketByToken.get(token);
  }

  /** USDC（HL spot token index 0）的 token 元数据；meta 未到时 undefined。 */
  get usdcToken(): T | undefined {
    return this.tokenByIndex.get(USDC_SPOT_TOKEN);
  }

  /** 该 token index 是否为 USDC（HL spot token index 0）。 */
  isUsdc(token: number): boolean {
    return token === USDC_SPOT_TOKEN;
  }

  /** token 元数据（Core↔HyperEVM published metadata）。 */
  tokenFor(token: number): T | undefined {
    return this.tokenByIndex.get(token);
  }

  /**
   * 只带 L1 名字符串的 wire 字段（ledger `feeToken`、借贷利息 `token`）→ 显示名；查无原样返回。
   * 只进渲染（ADR-0167）。
   */
  displayNameOf(l1Name: string): string {
    return this.tokenByName.get(l1Name)?.displayName ?? l1Name;
  }

  /** token 的最小单位精度；**不得**与下单 `szDecimals` 混用。 */
  weiDecimalsFor(token: number): number | undefined {
    return this.tokenByIndex.get(token)?.weiDecimals;
  }
}

/** 两级：markets 快照 → tokens 快照 → 索引。值类型在读出口一次收窄（建索引处就是它自己造的）。 */
const directoryCache = new WeakMap<object, WeakMap<object, unknown>>();

/**
 * 按 (markets, tokens) 两个快照**身份**缓存索引：同一份 meta 快照只建一次。
 *
 * 与 `spotUsdcMarketIndexFor` 同策略——快照身份本身就是缓存键，不依赖 React 记忆化，
 * `headless/` 之外（测试、application）同样复用。
 */
export function spotTokenDirectoryFor<
  M extends SpotMarketDirectoryRow,
  T extends SpotTokenDirectoryRow,
>(markets: ReadonlyArray<M>, tokens: ReadonlyArray<T>): SpotTokenDirectory<M, T> {
  let byTokens = directoryCache.get(markets);
  if (byTokens === undefined) {
    byTokens = new WeakMap();
    directoryCache.set(markets, byTokens);
  }
  const cached = byTokens.get(tokens);
  // 缓存键就是这对快照，存进去的必然是同一对建出的索引，故此处收窄安全。
  if (cached !== undefined) return cached as SpotTokenDirectory<M, T>;
  const directory = new SpotTokenDirectory(markets, tokens);
  byTokens.set(tokens, directory);
  return directory;
}
