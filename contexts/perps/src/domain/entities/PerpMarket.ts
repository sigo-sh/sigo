/**
 * D2 PerpMarket — HL 永续合约市场实体（替代旧架构的 `SymbolEntity`）。
 *
 * 字段对应 HL `meta.universe[i]` 一项；格式化方法委托到
 * `HyperliquidPriceFormat` value-object（domain 内部协议规则的单一源头）。
 *
 * 设计原则：
 * - 字段全 readonly；entity 不可变，refresh universe 时整体替换
 * - 主键是 `coin: string`（HL 升级稳定）；`assetIndex: number` 仅 runtime cache
 * - format 方法接 `string | number | BigNumber`，内部 `safeBN` 三守卫（NaN/0/空串）
 * - 商业 UI 展示规范走 `displayName` → `"{COIN}-USDC"`
 */
import BigNumber from "bignumber.js";

import {
  acceptsHlPriceInput,
  acceptsHlSizeInput,
  floorHlSizeToLot,
  formatHlDisplayPrice,
  formatHlPrice,
  formatHlSize,
  hlPriceScaleDecimals,
  isValidHlPriceTick,
  isValidHlSizeLot,
  roundHlPriceTo,
  safeBN,
  withThousands,
  type Numeric,
} from "@sigla/shared-kernel/server";

import type { MarginTier } from "../calculators/MMRCalculator";

/** HL 永续协议规定最小订单 notional value（USDC）。 */
export const MIN_NOTIONAL_USDC = 10;

/** 参考价是否可用于定量级：缺失 / 非数 / 0 视为未就绪。 */
function isUsableReferencePrice(
  referencePrice: Numeric | null | undefined,
): referencePrice is Numeric {
  if (referencePrice === null || referencePrice === undefined) return false;
  const bn = safeBN(referencePrice);
  return bn.isFinite() && !bn.isZero();
}

export interface PerpMarketFields {
  readonly coin: string;
  /**
   * HL 下单/撤单 action 的 `a` 字段值（wire asset id），不是 universe 数组下标。
   *
   * 主 DEX：等于 `meta.universe` 下标（与历史行为一致）。
   * Builder-deployed（HIP-3）DEX：`100000 + perpDexIndex * 10000 + indexInDexMeta`。
   * 见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/asset-ids
   */
  readonly assetIndex: number;
  readonly szDecimals: number;
  readonly maxLeverage: number;
  readonly onlyIsolated: boolean;
  readonly isDelisted: boolean;
  /**
   * 所属 builder-deployed（HIP-3）DEX 名；`null` = HL 主 DEX。
   * HIP-3 市场的 `coin` 恒为 `{dex}:{coin}` 形式（如 `xyz:NVDA`），前缀是 HL 一等标识不可剥离。
   */
  readonly perpDex?: string | null;
  /**
   * HL `universe[i].marginMode`（如 `"strictIsolated"` / `"noCross"`）；meta 未带时为 `null`。
   * pre-launch 判据依赖它，见 {@link isPreLaunchMarket}。
   */
  readonly marginMode?: string | null;
  /**
   * 该 coin 的 margin tiers（升序，由 `meta.marginTableId` + `meta.marginTables` 解析，
   * 见 {@link buildMarginTiers}）。**缺省 = meta 未带 tier 信息**的显式过渡态，退化单档
   * `[{ lowerBound: 0, maxLeverage }]`——MMR 公式在单档下自然等价（deduction 恒 0）。
   */
  readonly marginTiers?: ReadonlyArray<MarginTier>;
}

// Numeric / NumericInput / safeBN 三守卫由 @sigla/shared-kernel 提供（单一源头）

/** 永续展示单位去掉 HIP-3 dex 前缀；订阅、下单与持久化仍用完整 coin。 */
export function perpBaseSymbol(coin: string): string {
  return coin.slice(coin.indexOf(":") + 1);
}

/** 路由 coin 首帧已有，metadata 未解析时仍能给出正确头部名。 */
export function perpHeaderName(coin: string, quoteSymbol: string | undefined): string {
  if (!coin.includes(":")) return `${coin}-USDC`;
  const base = perpBaseSymbol(coin);
  return quoteSymbol ? `${base}-${quoteSymbol}` : base;
}

export class PerpMarket implements PerpMarketFields {
  readonly coin: string;
  readonly assetIndex: number;
  readonly szDecimals: number;
  readonly maxLeverage: number;
  readonly onlyIsolated: boolean;
  readonly isDelisted: boolean;
  /** 所属 HIP-3 DEX 名；`null` = 主 DEX。 */
  readonly perpDex: string | null;
  /** HL `universe[i].marginMode`；meta 未带时 `null`。 */
  readonly marginMode: string | null;
  /** 升序 tier 列表；**恒非空**（meta 未带时退化单档），margin / liq 计算直接取用。 */
  readonly marginTiers: ReadonlyArray<MarginTier>;

  readonly marketType = "perp" as const;

  get chaseKey(): string {
    return this.coin;
  }

  /** 是否属于 HL 主 DEX；false 表示 builder-deployed（HIP-3）市场。 */
  get isMainDex(): boolean {
    return this.perpDex === null;
  }

  /**
   * 是否仍可交易——交易页下单区 / 快捷下单 / 下单 CTA 的唯一判据，壳不得自拼 `isDelisted`。
   *
   * HL 下架后所有仓位按 1h TWAP oracle 价结算、挂单撤销，**之后不再接受任何新订单**
   * （https://hyperliquid.gitbook.io/hyperliquid-docs/trading/delisting），不存在 reduce-only 场景。
   * 主 DEX 下架市场仍留在 universe（历史 / 活动行按 coin 格式化要用它），故判据住读模型而非 repository。
   */
  get isTradable(): boolean {
    return !this.isDelisted;
  }

  constructor(fields: PerpMarketFields) {
    this.coin = fields.coin;
    this.assetIndex = fields.assetIndex;
    this.szDecimals = fields.szDecimals;
    this.maxLeverage = fields.maxLeverage;
    this.onlyIsolated = fields.onlyIsolated;
    this.isDelisted = fields.isDelisted;
    this.perpDex = fields.perpDex ?? null;
    this.marginMode = fields.marginMode ?? null;
    this.marginTiers =
      fields.marginTiers !== undefined && fields.marginTiers.length > 0
        ? fields.marginTiers
        : [{ lowerBound: new BigNumber(0), maxLeverage: fields.maxLeverage }];
  }

  get baseSymbol(): string {
    return perpBaseSymbol(this.coin);
  }

  /** UI 显示名 `{COIN}-USDC`（CONTEXT.md 市场显示规范）。 */
  get displayName(): string {
    return `${this.coin}-USDC`;
  }

  /** 交易头部读投影：抵押币由壳 join 既有 spot 目录，未解析时不臆造计价币。 */
  headerName(quoteSymbol: string | undefined): string {
    if (this.isMainDex) return this.displayName;
    return perpHeaderName(this.coin, quoteSymbol);
  }

  /**
   * Market 筛选项展示名（SIGLA-1289，对齐官方 `labelText`）：主 DEX 只印 `baseSymbol`
   * （如 `ETH`）；HIP-3 印 `{baseSymbol} ({dex})`（如 `TSLA (xyz)`，官方 `format: "full"`）。
   */
  get filterLabel(): string {
    return this.isMainDex ? this.baseSymbol : `${this.baseSymbol} (${this.perpDex})`;
  }

  /** HL 全局价格规则下该市场允许的最大小数位数：`max(0, 6 - szDecimals)`。 */
  get priceMaxDecimals(): number {
    return Math.max(0, 6 - this.szDecimals);
  }

  /**
   * 图表价格轴展示小数位：同时套「小数位上限 + 5 sig figs」取更严，对齐官方图表。
   * referencePrice 传当前 mark 价；缺省时回退到 {@link priceMaxDecimals}。
   */
  priceScaleDecimals(referencePrice?: Numeric | null): number {
    return hlPriceScaleDecimals(referencePrice, this.szDecimals, "perp");
  }

  // ---------------------------------------------------------------------------
  // price 三门（ADR-0134）：镜像权威值 / 协议量化 / 派生价差——**全部零可选参数**
  //
  // 门 1「镜像权威值」= 本段；门 2「协议量化」= roundToValidTick / toWirePrice（见「校验器」段）；
  // 门 3「派生价差」= formatPriceDeltaFormattedForDisplay。
  // ---------------------------------------------------------------------------

  /**
   * 门 1「镜像权威值」：只读展示 HL 权威价（mark / oracle / 成交价 / 强平价…），
   * 按原值量级定小数位，单次 `ROUND_HALF_UP` 舍入，整数位完整保留。
   *
   * 我们是第三方客户端，只读字段必须与官方前端逐位一致，否则用户跨端对账就报警；
   * 方向由 `docs/spikes/hl-display-rounding/FINDINGS.md` 六字段实测背书（已否证 FLOOR / CEIL /
   * HALF_EVEN / DOWN / UP）。**会真挂上链的价不走这门**，走 {@link roundToValidTick}。
   */
  formatOfficialPrice(value: Numeric): string {
    return formatHlDisplayPrice(safeBN(value), this.szDecimals, "perp");
  }

  /** 同 {@link formatOfficialPrice}，整数部分加千分位（UI 展示用）。 */
  formatOfficialPriceFormatted(value: Numeric): string {
    return withThousands(this.formatOfficialPrice(value));
  }

  /**
   * 同 {@link formatOfficialPrice}，再按当前价量级决定的 market 精度补齐尾零。
   * referencePrice 是显式依赖；实体不读行情，缺失 / 非法时以**值自身**作量级参考
   * （冷加载 mids 未到前不先补成 `maxDp` 位再回落，SIGLA-1228）。
   *
   * 🔴 `referencePrice` 只用于**整列对齐**（盘口 / 图表按统一 mid 量级铺位数）——
   * 权威单值（强平价 / entry / mark 等只读展示）必须传**值自身**作参考价。传别的参考价
   * 量级不同时，`padToDisplayDecimals` 的 `toFixed` 会把值舍到参考价的位数，
   * 丢掉值自身的有效位（SIGLA-1306：BTC Liq `4204.4` 被 mid `82493` 的 0 位小数舍成 `4204`）。
   */
  formatOfficialPriceForDisplay(
    value: Numeric,
    referencePrice: Numeric | null | undefined,
  ): string {
    return this.padToDisplayDecimals(
      this.formatOfficialPrice(value),
      this.priceScaleDecimals(isUsableReferencePrice(referencePrice) ? referencePrice : value),
    );
  }

  /** 同 {@link formatOfficialPriceForDisplay}，整数部分加千分位（UI 展示用）。 */
  formatOfficialPriceFormattedForDisplay(
    value: Numeric,
    referencePrice: Numeric | null | undefined,
  ): string {
    return withThousands(this.formatOfficialPriceForDisplay(value, referencePrice));
  }

  /**
   * 显式绑定参考价并只计算一次 market 展示精度，供整列价格共用。
   * 逐值行为等同 {@link formatOfficialPriceFormattedForDisplay}。
   *
   * 🔴 同上：仅用于盘口 / 图表这类**整列**按统一参考价对齐小数位的场景。单值权威展示
   * 不要绑这个 formatter——直接调 {@link formatOfficialPriceFormattedForDisplay}(value, value)。
   */
  createOfficialPriceFormatterForDisplay(
    referencePrice: Numeric | null | undefined,
  ): (value: Numeric) => string {
    // 参考价缺失时逐值取自身量级，与 formatOfficialPriceForDisplay(value, value) 一致
    const decimals = isUsableReferencePrice(referencePrice)
      ? this.priceScaleDecimals(referencePrice)
      : null;
    return (value) =>
      withThousands(
        this.padToDisplayDecimals(
          this.formatOfficialPrice(value),
          decimals ?? this.priceScaleDecimals(value),
        ),
      );
  }

  // --- 迁移期转发壳（ADR-0134「落地序」，由 SIGLA-744..747 逐面消化后删除）-------
  // 方向固定在改造前的 ROUND_FLOOR、零可选参：本票只定形门，不替 callsite 判意图。

  /**
   * @deprecated 方向不具名的旧门。按意图迁移——只读展示走 {@link formatOfficialPrice}，
   * 写路径走 {@link roundToValidTick}（side 必填），序列化走 {@link toWirePrice}。
   */
  formatPrice(value: Numeric): string {
    return formatHlPrice(safeBN(value), this.szDecimals, "perp", BigNumber.ROUND_FLOOR);
  }

  /** @deprecated 见 {@link formatPrice}；展示面改走 {@link formatOfficialPriceFormatted}。 */
  formatPriceFormatted(value: Numeric): string {
    return withThousands(this.formatPrice(value));
  }

  /** @deprecated 见 {@link formatPrice}；展示面改走 {@link formatOfficialPriceForDisplay}。 */
  formatPriceForDisplay(value: Numeric, referencePrice: Numeric | null | undefined): string {
    return this.padToDisplayDecimals(
      this.formatPrice(value),
      this.priceScaleDecimals(referencePrice),
    );
  }

  /**
   * @deprecated 见 {@link formatPrice}；展示面改走
   * {@link formatOfficialPriceFormattedForDisplay}。
   */
  formatPriceFormattedForDisplay(
    value: Numeric,
    referencePrice: Numeric | null | undefined,
  ): string {
    return withThousands(this.formatPriceForDisplay(value, referencePrice));
  }

  /**
   * 展示用**价格差**（Scale 步长 / 价差等派生量）——**不抛错**。
   *
   * 价差不是可提交价格：它可以小于该市场的最小 tick（如 BTC 90000.1→90000.2 铺 3 档，步长 0.05），
   * 走 {@link formatPrice} 会 RangeError 崩整页。故只按参考价量级的展示小数位定点、加千分位，
   * 不套 HL 的 5 sig figs / tick 规则（镜像 size 侧 {@link formatSize} 与
   * {@link formatSizeForDisplay} 的同一分工）。舍入取 ROUND_HALF_UP：这是纯展示值，
   * 截断会把「比展示精度小一点」的真实步长印成 0，四舍五入更贴近它的真值。
   *
   * 非零差值在参考价那一档精度下仍四舍五入成 0 时（如 BTC 90000 量级只有 0 位小数、步长 0.05），
   * 退到该市场的小数位上限重印：印 `0` 会把「阶梯有宽度」说成「没宽度」，比多几位小数更误导。
   */
  formatPriceDeltaFormattedForDisplay(
    value: Numeric,
    referencePrice: Numeric | null | undefined,
  ): string {
    const parsed = safeBN(value);
    const atScale = parsed.toFixed(
      this.priceScaleDecimals(referencePrice),
      BigNumber.ROUND_HALF_UP,
    );
    const collapsedToZero = !parsed.isZero() && safeBN(atScale).isZero();
    return withThousands(
      collapsedToZero ? parsed.toFixed(this.priceMaxDecimals, BigNumber.ROUND_HALF_UP) : atScale,
    );
  }

  /** 已过规则的价格串补齐到展示小数位；方向已由上游那道门定死，这里只补尾零。 */
  private padToDisplayDecimals(formatted: string, decimals: number): string {
    return safeBN(formatted).toFixed(decimals);
  }

  /** 按 HL 大小规则格式化（truncate 到 `szDecimals`）。 */
  formatSize(value: Numeric): string {
    return formatHlSize(safeBN(value), this.szDecimals);
  }

  /**
   * 展示用 size（整数部分加千分位）。**面向渲染、不抛错**——委托不抛错的
   * {@link formatSizeForDisplay}（同 ROUND_FLOOR 截断规则，补齐 `szDecimals`，
   * sub-lot → 补零后的 0）。绝不用会抛 RangeError 的 {@link formatSize}：逐行展示
   * 某档位 dust 截断为 0 时会整页崩溃（见 portfolio activity dust 行）。
   */
  formatSizeFormatted(value: Numeric): string {
    return withThousands(this.formatSizeForDisplay(value));
  }

  /**
   * 向下截断到 HL lot（szDecimals）并返回 BigNumber——**不抛错**，sub-lot → 0。
   *
   * 与 {@link formatSize} 同截断规则，但 formatSize 面向提交（0 抛 RangeError），
   * 本方法面向展示 / 可提交守卫：拿到 0 可直接 `toFixed()` 显示并禁用提交，
   * 不会在渲染期崩溃。镜像价格侧的 {@link roundToValidTick}。
   */
  roundSizeToLot(value: Numeric): BigNumber {
    return floorHlSizeToLot(safeBN(value), this.szDecimals);
  }

  /** 输入框回填用 size：对齐 lot、dust 安全，但不补尾随零。 */
  formatSizeForInput(value: Numeric): string {
    return this.roundSizeToLot(value).toFixed();
  }

  /**
   * 展示用 size 格式化（**不抛错**；补齐 `szDecimals`，sub-lot → 补零后的 0）。
   *
   * 与 {@link formatSize} 同截断规则，但 formatSize 面向**订单提交**（0 抛 RangeError）；
   * 本方法面向**渲染**（盘口/成交等逐行展示），委托不抛错的 {@link roundSizeToLot}，
   * 避免某档位 size 截断为 0 时整页崩溃。
   */
  formatSizeForDisplay(value: Numeric): string {
    return this.roundSizeToLot(value).toFixed(this.szDecimals);
  }

  /**
   * 近似展示用 size（`~` 前缀那类 estimate；ROUND_HALF_UP 到 `szDecimals` + 千分位）。
   *
   * 与 {@link formatSizeForDisplay} 的 ROUND_FLOOR 分工：后者面向 lot 对齐与可提交守卫，
   * 截断才是对的；本方法面向**不落 wire 的估算值**（TWAP 每子单量），官方同口径取四舍五入
   * （SIGLA-141 实测：100 HYPE / 30m ⇒ 100 ÷ 61 = 1.6393 官方印 `~1.64` 而非 `1.63`）。
   */
  formatApproxSize(value: Numeric): string {
    const bn = safeBN(value);
    const safe = bn.isFinite() ? bn : new BigNumber(0);
    return withThousands(safe.toFixed(this.szDecimals, BigNumber.ROUND_HALF_UP));
  }

  /**
   * Order Book quote-unit 展示：whole USDC、half-up，并为整数部分加千分位。
   *
   * quote **金额**展示归 kernel 四门（ADR-0132）；本方法留在 entity 的唯一理由是**位数是 0 不是 2**
   * ——盘口按整数 USDC 堆量是 HL 官方盘口口径，不是第五种舍位意图。方向与「镜像权威值」门同源
   * （HALF_UP，`docs/spikes/hl-display-rounding/FINDINGS.md`），但不能借道那道门：
   * 门先定到 2dp，再取整就成了双重舍位（0.499 会被印成 `1`）。
   */
  formatOrderBookQuoteValue(value: Numeric): string {
    const rounded = safeBN(value).integerValue(BigNumber.ROUND_HALF_UP);
    return rounded.isZero() ? "0" : withThousands(rounded.toFixed());
  }

  /**
   * 所选杠杆对应的有限最大仓位名义额。
   *
   * margin tiers 按 lowerBound 升序；最后一个仍允许所选杠杆的 tier 之后，
   * 下一档 lowerBound 即为有限上界。没有下一档时该杠杆没有可展示的有限上界。
   */
  maxPositionNotionalAtLeverage(leverage: number): BigNumber | null {
    let eligibleTierIndex = -1;

    for (const [index, tier] of this.marginTiers.entries()) {
      if (tier.maxLeverage >= leverage) eligibleTierIndex = index;
    }

    return this.marginTiers[eligibleTierIndex + 1]?.lowerBound ?? null;
  }

  // ---------------------------------------------------------------------------
  // 校验器
  // ---------------------------------------------------------------------------

  isValidPriceTick(value: Numeric): boolean {
    return isValidHlPriceTick(safeBN(value), this.szDecimals);
  }

  /**
   * 价格输入框编辑态的键入接纳门：判**字符串**（尾随零 / 尾随点计入），与数值级
   * {@link isValidPriceTick}（提交门）并列。规则见 kernel `acceptsHlPriceInput`。
   */
  acceptsPriceInput(raw: string): boolean {
    return acceptsHlPriceInput(raw, this.szDecimals);
  }

  /**
   * 门 2「协议量化」：把价格对齐到合法 HL tick，`side` 必填——buy → floor / sell → ceil。
   *
   * 规整本身不得损害用户：买不比意图贵、卖不比意图便宜（ADR-0134 决策 1；HL 文档只定义
   * 什么是合法价，不规定客户端往哪边规整）。写路径与输入回填共用这一个门，两者必须同值。
   * 保证返回值满足 {@link isValidPriceTick}。
   */
  roundToValidTick(value: Numeric, side: "buy" | "sell"): string {
    return roundHlPriceTo(safeBN(value), this.szDecimals, side);
  }

  /**
   * 门 2 的序列化端：断言价已是合法 tick 并返回 wire 串，**不合法直接抛**。
   *
   * infrastructure 层没有 `side`、无从决定方向，故不做规整——规整是 application 层的事
   * （ADR-0134 决策 3）。上游漏规整是 bug，要在开发期炸出来，不能被一个默认舍入悄悄兜住。
   *
   * @throws {RangeError} 价 ≤ 0 或不满足 {@link isValidPriceTick}
   */
  toWirePrice(value: Numeric): string {
    const price = safeBN(value);
    if (price.isLessThanOrEqualTo(0) || !this.isValidPriceTick(price)) {
      throw new RangeError(
        // eslint-disable-next-line quote-format-gate/no-bare-tofixed-display -- 开发者诊断用 RangeError 消息，不是用户展示文本
        `[${this.coin}] price ${price.toFixed()} is not a valid HL tick; round it with roundToValidTick(value, side) first`,
      );
    }
    return price.toFixed();
  }

  isValidSizeLot(value: Numeric): boolean {
    return isValidHlSizeLot(safeBN(value), this.szDecimals);
  }

  /**
   * 数量输入框编辑态的键入接纳门：判**字符串**（`szDecimals=0` 拒小数点、尾随零计入），
   * 与数值级 {@link isValidSizeLot}（提交门）并列。规则见 kernel `acceptsHlSizeInput`。
   */
  acceptsSizeInput(raw: string): boolean {
    return acceptsHlSizeInput(raw, this.szDecimals);
  }

  /** 校验订单 notional 是否 ≥ $10（HL 协议最小订单金额）。 */
  isAboveMinNotional(price: Numeric, size: Numeric): boolean {
    const p = safeBN(price);
    const s = safeBN(size);
    if (p.isLessThanOrEqualTo(0) || s.isLessThanOrEqualTo(0)) return false;
    return p.multipliedBy(s).isGreaterThanOrEqualTo(MIN_NOTIONAL_USDC);
  }
}
