/**
 * spot → USDC 估值的 VO 对（ADR-0129 决策 1）：**拓扑索引** + **当帧估值器**。
 *
 * - {@link SpotUsdcMarketIndex} 只由拓扑（spot meta 快照）建，字段里没有任何价格。
 * - {@link SpotUsdcValuation} 是 `(索引, 价格帧)` 的薄包装，构造 O(1)。
 *
 * 为什么必须拆开：价格帧每 tick 换身份、拓扑不换。两者一旦揉进同一个扁平数组，索引就只能
 * 每帧重建——那正是 SIGLA-697 profile 里 `BigNumber` 28.2% + GC 27.3% 的病根（O(dex × market)）。
 * 消费方只拿得到 `markFor`、拿不到市场数组，故结构上不可能再写出按市场整份重扫的估值。
 *
 * 两者写在同一文件：索引的 `valuationWith` 与估值器互为对方的构造入口，拆文件即成 import 环。
 */
import BigNumber from "bignumber.js";

/** HL spot 结算 token（USDC）的 token index，协议常量。 */
export const USDC_SPOT_TOKEN = 0;

/**
 * 价格帧读口：按 wsCoin 交出该市场的官方 mark（base 以 quote 计价），缺帧 → undefined。
 *
 * 收函数而不是 Map：wire 的字符串 markPx 由调用方（ACL）解析成 BigNumber，且**按需解析**——
 * 为一个 collateral token 估值不该把整张行情表 parse 一遍。
 */
export type SpotMarkPxFrame = (wsCoin: string) => BigNumber | undefined;

/** base token 折成 quote token 的一条市场路径。 */
export interface SpotUsdcMarketRoute {
  readonly quoteToken: number;
  /** HL WS / l2Book 订阅用 coin 标识；价格帧按它查 markPx。 */
  readonly wsCoin: string;
}

/** 建索引只需这几个拓扑字段；`SpotMarket` 结构性满足。 */
export interface SpotUsdcMarketTopology {
  /** base token 的 coin 名（HL spot meta token 名）。非唯一——同一名可配多种 quote。 */
  readonly name: string;
  readonly tokenIdx: number;
  readonly quoteTokenIdx: number;
  readonly wsCoin: string;
}

const EMPTY_ROUTES: ReadonlyArray<SpotUsdcMarketRoute> = [];
/** coin 名撞上多个 USDC 直报价 token 的哨兵；token index 恒为非负，故 -1 不会误撞。 */
const AMBIGUOUS_COIN = -1;
const ONE = new BigNumber(1);

export class SpotUsdcMarketIndex {
  private readonly routesByBaseToken: Map<number, SpotUsdcMarketRoute[]>;
  private readonly usdcQuotedTokenByCoin: Map<string, number>;

  constructor(markets: Iterable<SpotUsdcMarketTopology>) {
    this.routesByBaseToken = new Map();
    this.usdcQuotedTokenByCoin = new Map();
    for (const market of markets) {
      const route: SpotUsdcMarketRoute = {
        quoteToken: market.quoteTokenIdx,
        wsCoin: market.wsCoin,
      };
      const routes = this.routesByBaseToken.get(market.tokenIdx);
      if (routes === undefined) this.routesByBaseToken.set(market.tokenIdx, [route]);
      else routes.push(route);

      if (market.quoteTokenIdx !== USDC_SPOT_TOKEN) continue;
      const known = this.usdcQuotedTokenByCoin.get(market.name);
      if (known === undefined) this.usdcQuotedTokenByCoin.set(market.name, market.tokenIdx);
      else if (known !== market.tokenIdx) {
        this.usdcQuotedTokenByCoin.set(market.name, AMBIGUOUS_COIN);
      }
    }
  }

  /** 该 base token 的全部报价路径；建索引时定好，查询 O(1)。 */
  routesFor(token: number): ReadonlyArray<SpotUsdcMarketRoute> {
    return this.routesByBaseToken.get(token) ?? EMPTY_ROUTES;
  }

  /**
   * coin 名唯一对应的 USDC 直报价 base token；无直报价市场或同名多 token 时 undefined。
   * 供 quote coin → spot token 的反查，歧义名**不猜**。
   */
  usdcQuotedToken(coin: string): number | undefined {
    if (coin === "USDC") return USDC_SPOT_TOKEN;
    const token = this.usdcQuotedTokenByCoin.get(coin);
    return token === undefined || token === AMBIGUOUS_COIN ? undefined : token;
  }

  /** 绑定一帧价格得到当帧估值器；构造 O(1)。 */
  valuationWith(frame: SpotMarkPxFrame): SpotUsdcValuation {
    return new SpotUsdcValuation(this, frame);
  }
}

export class SpotUsdcValuation {
  private readonly index: SpotUsdcMarketIndex;
  private readonly frame: SpotMarkPxFrame;
  /**
   * 当帧的已解析 mark。帧不可变，故同一实例内复用与重算等价；跨 render 的复用不归它管——
   * 那是 feed store 合帧那一票（ADR-0129 决策 3）的事，本 VO 只保证单次估值不重复解析。
   */
  private readonly resolved: Map<number, BigNumber | undefined>;

  constructor(index: SpotUsdcMarketIndex, frame: SpotMarkPxFrame) {
    this.index = index;
    this.frame = frame;
    this.resolved = new Map();
  }

  /**
   * token 的 USDC 估值价：O(1) 查表 + **至多一跳** quote 换算（直报价优先，其次经 quote token
   * 的 USDC 直报价折算）。无路径或价格缺帧 → undefined，**不伪造价格**。
   */
  markFor(token: number): BigNumber | undefined {
    if (token === USDC_SPOT_TOKEN) return ONE;
    const cached = this.resolved.get(token);
    if (cached !== undefined || this.resolved.has(token)) return cached;
    const mark = this.resolveMark(token);
    this.resolved.set(token, mark);
    return mark;
  }

  /** 转发索引的 coin 名反查：消费方只持有估值器，不该为此再拿一遍市场拓扑。 */
  usdcQuotedToken(coin: string): number | undefined {
    return this.index.usdcQuotedToken(coin);
  }

  private resolveMark(token: number): BigNumber | undefined {
    let viaQuote: BigNumber | undefined;
    for (const route of this.index.routesFor(token)) {
      const markPx = this.frame(route.wsCoin);
      if (markPx === undefined) continue;
      if (route.quoteToken === USDC_SPOT_TOKEN) return markPx;
      if (viaQuote !== undefined) continue;
      const quoteMark = this.directUsdcMark(route.quoteToken);
      if (quoteMark !== undefined) viaQuote = markPx.multipliedBy(quoteMark);
    }
    return viaQuote;
  }

  /** 第二跳只认 quote token 的**直接** USDC 报价——换算至多一跳，不做图搜索。 */
  private directUsdcMark(token: number): BigNumber | undefined {
    if (token === USDC_SPOT_TOKEN) return ONE;
    for (const route of this.index.routesFor(token)) {
      if (route.quoteToken !== USDC_SPOT_TOKEN) continue;
      const markPx = this.frame(route.wsCoin);
      if (markPx !== undefined) return markPx;
    }
    return undefined;
  }
}

const indexByTopologySnapshot = new WeakMap<object, SpotUsdcMarketIndex>();
const valuationByIndex = new WeakMap<
  SpotUsdcMarketIndex,
  WeakMap<SpotMarkPxFrame, SpotUsdcValuation>
>();

/**
 * 按拓扑快照**身份**缓存索引：同一份 markets 数组只建一次（ADR-0131 决策 1 的计数护栏）。
 *
 * 不依赖 React 记忆化——快照身份本身就是缓存键，`headless/` 之外（测试、application）同样复用。
 */
export function spotUsdcMarketIndexFor(
  markets: ReadonlyArray<SpotUsdcMarketTopology>,
): SpotUsdcMarketIndex {
  const cached = indexByTopologySnapshot.get(markets);
  if (cached !== undefined) return cached;
  const index = new SpotUsdcMarketIndex(markets);
  indexByTopologySnapshot.set(markets, index);
  return index;
}

/**
 * 按 (索引, 价格帧读口) 两个**身份**缓存当帧估值器。
 *
 * 构造本身是 O(1)，缓存要的不是省这一下——是让估值器的**身份在同一帧内恒定**：下游的摘要投影
 * 以输入身份判「要不要重算」（ADR-0129 决策 3），每 render 新造一个估值器会让那层记忆化永远
 * 命不中。顺带把实例内已解析的 mark 也留到下一次 render。
 *
 * 🔴 `frame` **既是读口也是身份键**——调用方必须让它随价格帧一起换身份、且只随它换
 * （见 `useSpotUsdcValuation`）。每 render 新建闭包会让缓存恒不命中，反之复用错的闭包会交出旧价。
 */
export function spotUsdcValuationFor(
  index: SpotUsdcMarketIndex,
  frame: SpotMarkPxFrame,
): SpotUsdcValuation {
  let byFrame = valuationByIndex.get(index);
  if (byFrame === undefined) {
    byFrame = new WeakMap();
    valuationByIndex.set(index, byFrame);
  }
  const cached = byFrame.get(frame);
  if (cached !== undefined) return cached;
  const valuation = index.valuationWith(frame);
  byFrame.set(frame, valuation);
  return valuation;
}

/**
 * 一行 spot 余额的 USDC 估值 = total × 估值价（余额表同口径）；估不出价 → undefined，**不拿 0 冒充**。
 */
export function spotBalanceUsdcValue(
  balance: { readonly token: number; readonly total: BigNumber },
  valuation: Pick<SpotUsdcValuation, "markFor">,
): BigNumber | undefined {
  return valuation.markFor(balance.token)?.multipliedBy(balance.total);
}
