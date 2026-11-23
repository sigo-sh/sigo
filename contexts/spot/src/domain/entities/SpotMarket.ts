/**
 * SpotMarket — 现货市场读投影 Entity（spot domain）。
 *
 * 与 perps 的 `PerpMarket` 并列、**不复用**。spot 价格精度规则 `MAX_SPOT_DECIMALS = 8`
 *（对比 perps 的 6），经 shared-kernel `formatHlPrice/...(type="spot")` 单一源头落地。
 * 见 contexts/spot/CONTEXT.md。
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
} from "@sigla/shared-kernel";

const SPOT_MAX_DECIMALS = 8;

/**
 * HL 官方前端 market selector 不收的计价币（两网同；官方 config chunk `["USDH"]`，按 `toUpperCase()` 比对）。
 * USDH 是 HIP-4 outcome 的计价币，官方把它计价的 pair 整体剥离出 spot 列表；pair 照常可交易。
 */
const SELECTOR_HIDDEN_QUOTES: ReadonlySet<string> = new Set(["USDH"]);

/**
 * HL 官方前端 market selector 不收的 base token 名（官方 config chunk `["XMR1","FXMR"]`，按 `toUpperCase()` 比对
 * raw token 名 `e.base`；2026-10-09 mainnet `config-DgrJgRxr.js` / testnet `config-B9nbF9py.js`）。
 */
const SELECTOR_HIDDEN_BASES: ReadonlySet<string> = new Set(["XMR1", "FXMR"]);

/** HL 官方前端 market selector 在 All tab 隐藏的 spot symbol（两网同；官方 `tab === "all" && symbol === "PEPE"`）。 */
const ALL_TAB_HIDDEN_SYMBOLS: ReadonlySet<string> = new Set(["PEPE"]);

export interface SpotMarketFields {
  /** 现货 pair 主键，如 `"HYPE/USDC"` 的 base coin 名（HL spot meta token 名）。非唯一——同一 token 可配多种 quote。 */
  readonly name: string;
  /**
   * Base token 在 HL `spotMetaAndAssetCtxs` 中的 token index（`meta.tokens` 数组下标）。
   * 唯一标识该 token，用于 balance.token → market 的反查（USDC Value 查价路径）。
   */
  readonly tokenIdx: number;
  /**
   * HL spot 下单用 index：`universe[i].index`（即 u.index，对应 u.name 中的 "@N"）。
   * 下单 `a` 字段 = `10000 + assetIndex`。
   */
  readonly assetIndex: number;
  /**
   * HL WS / l2Book 订阅用 coin 标识：`universe[i].name`（如 `"PURR/USDC"` 或 `"@5"`）。
   * PURR/USDC 是 HL 首个 spot pair，u.name = "PURR/USDC"（非 "@N"）；其余 pair 均为 "@{u.index}"。
   * 绝对不能用数组下标 i 或 u.index 替代——两者在 index 有跳跃时与 u.name 不同。
   */
  readonly wsCoin: string;
  readonly szDecimals: number;
  /** quote token 名（HL spot 多为 USDC）。 */
  readonly quote: string;
  /** Quote token 的 HL token index；跨资产估值只按该稳定身份关联。 */
  readonly quoteTokenIdx: number;
  /**
   * base token 的 HL token 标识（`tokens[i].tokenId`，32 位 hex / 16 字节）。
   * 官方 Balances「Contract」列展示的就是它（**非** `evmContract.address`——后者对原生 gas
   * token HYPE 为零地址）。缩写规则 `0x{前4}…{后4}`，如 HYPE `0x7317beb7…e7ab` → `0x7317…e7ab`。
   */
  readonly tokenId: string;
  /**
   * base token 是否为 HL 原生 canonical token（USDC / PURR）。
   */
  readonly isCanonical: boolean;
  /** 是否命中 HL 官方前端 Strict Market 策展名单；与链上 isCanonical 无关。 */
  readonly isStrict: boolean;
  /**
   * base token 的 **Spot Token Display Name**（shared-kernel 按网络映射，如 testnet `TZERO` → `USDT`）。
   * 只进渲染与 URL，不得当 key。缺省 = L1 名 `name`（未命中映射表即原样）。
   */
  readonly baseDisplayName?: string;
  /** quote token 的显示名（mainnet `USDT0` → `USDT`）；缺省 = L1 名 `quote`。 */
  readonly quoteDisplayName?: string;
  /** base token 的 weiDecimals（Fee 列非 quote 计价时的显示位数；不得用 `szDecimals`）。缺省 = 未知。 */
  readonly baseWeiDecimals?: number;
}

export class SpotMarket implements SpotMarketFields {
  readonly name: string;
  readonly tokenIdx: number;
  readonly assetIndex: number;
  readonly wsCoin: string;
  readonly szDecimals: number;
  readonly quote: string;
  readonly quoteTokenIdx: number;
  readonly tokenId: string;
  readonly isCanonical: boolean;
  readonly isStrict: boolean;
  readonly baseWeiDecimals?: number;
  readonly marketType = "spot" as const;
  // 显示名用 `#` 私有字段 + getter：`{ ...market, name }` 展开实体再造时不夹带旧显示名，缺省随 L1 名走。
  readonly #baseDisplayName: string | undefined;
  readonly #quoteDisplayName: string | undefined;

  get chaseKey(): string {
    return this.wsCoin;
  }

  constructor(fields: SpotMarketFields) {
    this.name = fields.name;
    this.tokenIdx = fields.tokenIdx;
    this.assetIndex = fields.assetIndex;
    this.wsCoin = fields.wsCoin;
    this.szDecimals = fields.szDecimals;
    this.quote = fields.quote;
    this.quoteTokenIdx = fields.quoteTokenIdx;
    this.tokenId = fields.tokenId;
    this.isCanonical = fields.isCanonical;
    this.isStrict = fields.isStrict;
    if (fields.baseWeiDecimals !== undefined) this.baseWeiDecimals = fields.baseWeiDecimals;
    this.#baseDisplayName = fields.baseDisplayName;
    this.#quoteDisplayName = fields.quoteDisplayName;
  }

  /** base token 显示名（如 testnet `TZERO` → `USDT`）；只进渲染与 URL。 */
  get baseDisplayName(): string {
    return this.#baseDisplayName ?? this.name;
  }

  /** quote token 显示名（如 mainnet `USDT0` → `USDT`）；只进渲染与 URL。 */
  get quoteDisplayName(): string {
    return this.#quoteDisplayName ?? this.quote;
  }

  /**
   * **选择器上架**：该 pair 是否作为 spot 行出现在 market selector（任一 tab 与搜索）。
   * 镜像官方前端：quote 为 USDH、或 base（L1 名）为 XMR1 / FXMR（均大小写不敏感）的 pair 不上架，与 Strict 无关。
   * 官方对 outcome token pair 豁免这条，但它们另被「spot 行不收 outcome」排除出 Spot / All tab，
   * 现网 outcome token 全以 USDH 计价，故这里一并不上架、不单独判 outcome。
   */
  get isSelectorListed(): boolean {
    return (
      !SELECTOR_HIDDEN_QUOTES.has(this.quote.toUpperCase()) &&
      !SELECTOR_HIDDEN_BASES.has(this.name.toUpperCase())
    );
  }

  /** **All tab 隐藏**：镜像官方前端，base 为 `PEPE` 的 spot 行不进 All tab（Spot tab / 搜索 / Favorites 照常）。 */
  get isHiddenFromAllTab(): boolean {
    return ALL_TAB_HIDDEN_SYMBOLS.has(this.name);
  }

  /**
   * 本 pair 内某个 token（按 L1 名）的显示名：base / quote 命中即取对应显示名，否则原样返回。
   * 给只带 L1 名字符串的 wire 字段（如 spot fill 的 `feeToken`）找展示名用。
   */
  tokenDisplayName(l1Name: string): string {
    if (l1Name === this.name) return this.baseDisplayName;
    if (l1Name === this.quote) return this.quoteDisplayName;
    return l1Name;
  }

  /**
   * UI 显示名 `{BASE 显示名}/{QUOTE 显示名}`（如 testnet `USDT/USDC`、mainnet `HYPE/USDT`），镜像官方前端。
   * **非唯一**（testnet 两个 `ENA/USDC`）——身份一律用 `wsCoin`，URL 定位串走 `spotMarketLocator`。
   */
  get displayName(): string {
    return `${this.baseDisplayName}/${this.quoteDisplayName}`;
  }

  /**
   * 官方 Balances「Contract」列展示值：settlement token USDC（token index 0）返回 `null`，
   * 其余 token（含 canonical PURR）返回 `tokenId`。UI 侧再做 `0x…` 缩写。
   */
  get contractAddress(): string | null {
    return this.tokenIdx === 0 ? null : this.tokenId;
  }

  /** HL WS / Info API 用的 spot pair identifier；等于 `universe[i].name`（如 `"PURR/USDC"` 或 `"@5"`）。 */
  get hlCoin(): string {
    return this.wsCoin;
  }

  /** spot 价格最大小数位数 = max(0, 8 - szDecimals)；对应最小 tick = 10^(-priceMaxDecimals)。 */
  get priceMaxDecimals(): number {
    return Math.max(0, SPOT_MAX_DECIMALS - this.szDecimals);
  }

  /**
   * 图表价格轴展示小数位：同时套「小数位上限 + 5 sig figs」取更严，对齐官方图表。
   * referencePrice 传当前 mid 价；缺省时回退到 {@link priceMaxDecimals}。
   */
  priceScaleDecimals(referencePrice?: Numeric | null): number {
    return hlPriceScaleDecimals(referencePrice, this.szDecimals, "spot");
  }

  /**
   * 当前价量级下的**最小合法价格增量**（下单卡 ± 步进的口径）。
   *
   * HL 的价格规则是「小数位上限 ∧ 5 sig figs」两条取更严，故 tick 不是常量、随价量级变——
   * 直接复用 {@link priceScaleDecimals} 的同一裁决，不另起一套。
   * ⚠️ 与**盘口 grouping 档**（`activeStep`）是两码事：那是展示偏好，用户能调到 10，
   * 拿它当步长会让 ± 一下跳十档。
   */
  priceTick(referencePrice?: Numeric | null): BigNumber {
    return new BigNumber(1).shiftedBy(-this.priceScaleDecimals(referencePrice));
  }

  // ---------------------------------------------------------------------------
  // price 三门（ADR-0134）：镜像权威值 / 协议量化 / 派生价差——**全部零可选参数**
  //
  // 门 1「镜像权威值」= 本段；门 2「协议量化」= roundToValidTick / toWirePrice。
  // 门名与 perps `PerpMarket` / outcome `OutcomeMarket` 同名同向，跨 context 不另起一套。
  // ---------------------------------------------------------------------------

  /**
   * 门 1「镜像权威值」：只读展示 HL 权威价，按原值量级与 spot 小数位上限定精度，
   * 单次 `ROUND_HALF_UP` 舍入，整数位完整保留。
   *
   * 我们是第三方客户端，只读字段必须与官方前端逐位一致；方向由
   * `docs/spikes/hl-display-rounding/FINDINGS.md` 实测背书。会真挂上链的价走
   * {@link roundToValidTick}。
   */
  formatOfficialPrice(value: Numeric): string {
    return formatHlDisplayPrice(safeBN(value), this.szDecimals, "spot");
  }

  /** 同 {@link formatOfficialPrice}，整数部分加千分位（UI 展示用）。 */
  formatOfficialPriceFormatted(value: Numeric): string {
    return withThousands(this.formatOfficialPrice(value));
  }

  /** 同 {@link formatOfficialPriceFormatted}，再按当前价量级补齐 market 精度尾零。 */
  formatOfficialPriceFormattedForDisplay(
    value: Numeric,
    referencePrice: Numeric | null | undefined,
  ): string {
    const price = safeBN(this.formatOfficialPrice(value)).toFixed(
      this.priceScaleDecimals(referencePrice),
    );
    return withThousands(price);
  }

  /** 绑定参考价并只计算一次展示精度，整列盘口共用。 */
  createOfficialPriceFormatterForDisplay(
    referencePrice: Numeric | null | undefined,
  ): (value: Numeric) => string {
    const decimals = this.priceScaleDecimals(referencePrice);
    return (value) => withThousands(safeBN(this.formatOfficialPrice(value)).toFixed(decimals));
  }

  // --- 迁移期转发壳（ADR-0134「落地序」，由 SIGLA-744 / 747 消化后删除）----------
  // 方向固定在改造前的 ROUND_FLOOR、零可选参：本票只定形门，不替 callsite 判意图。

  /**
   * @deprecated 方向不具名的旧门。按意图迁移——只读展示走 {@link formatOfficialPrice}，
   * 写路径走 {@link roundToValidTick}（side 必填），序列化走 {@link toWirePrice}。
   */
  formatPrice(value: Numeric): string {
    return formatHlPrice(safeBN(value), this.szDecimals, "spot", BigNumber.ROUND_FLOOR);
  }

  /** @deprecated 见 {@link formatPrice}；展示面改走 {@link formatOfficialPriceFormatted}。 */
  formatPriceFormatted(value: Numeric): string {
    return withThousands(this.formatPrice(value));
  }

  /**
   * @deprecated 见 {@link formatPrice}；展示面改走
   * {@link formatOfficialPriceFormattedForDisplay}。
   */
  formatPriceFormattedForDisplay(
    value: Numeric,
    referencePrice: Numeric | null | undefined,
  ): string {
    const price = safeBN(this.formatPrice(value)).toFixed(this.priceScaleDecimals(referencePrice));
    return withThousands(price);
  }

  formatSize(value: Numeric): string {
    return formatHlSize(safeBN(value), this.szDecimals);
  }

  /**
   * 把数量对齐到 `szDecimals` lot（ROUND_FLOOR）。拿到 0 可直接当「sub-lot / 非法输入」拦下，
   * 不会像 {@link formatSize} 那样抛 RangeError。镜像 perps `PerpMarket.roundSizeToLot`。
   */
  roundSizeToLot(value: Numeric): BigNumber {
    return floorHlSizeToLot(safeBN(value), this.szDecimals);
  }

  /**
   * 展示用 size 格式化（**不抛错**；补齐 `szDecimals`，sub-lot → 补零后的 0）。
   *
   * 与 {@link formatSize} 同截断规则，但 formatSize 面向**订单提交**（0 抛 RangeError）；
   * 本方法面向**渲染**（盘口/成交等逐行展示），委托不抛错的 `floorHlSizeToLot`，
   * 避免某档位 size 截断为 0 时整页崩溃。镜像 perps 的 `PerpMarket.formatSizeForDisplay`。
   */
  formatSizeForDisplay(value: Numeric): string {
    return floorHlSizeToLot(safeBN(value), this.szDecimals).toFixed(this.szDecimals);
  }

  formatSizeFormatted(value: Numeric): string {
    return withThousands(this.formatSizeForDisplay(value));
  }

  /**
   * 近似展示用 size（`~` 前缀那类 estimate；ROUND_HALF_UP 到 `szDecimals` + 千分位）。
   *
   * 与 {@link formatSizeForDisplay} 的 ROUND_FLOOR 分工：后者面向 lot 对齐与可提交守卫，
   * 截断才是对的；本方法面向**不落 wire 的估算值**（TWAP 每子单量），官方同口径取四舍五入
   * （SIGLA-141 实测：100 HYPE / 30m ⇒ 100 ÷ 61 = 1.6393 官方印 `~1.64` 而非 `1.63`）。
   * 镜像 perps 的 `PerpMarket.formatApproxSize`。
   */
  formatApproxSize(value: Numeric): string {
    const bn = safeBN(value);
    const safe = bn.isFinite() ? bn : new BigNumber(0);
    return withThousands(safe.toFixed(this.szDecimals, BigNumber.ROUND_HALF_UP));
  }

  isValidPriceTick(value: Numeric): boolean {
    return isValidHlPriceTick(safeBN(value), this.szDecimals, "spot");
  }

  /**
   * 价格输入框编辑态的键入接纳门：判**字符串**（尾随零 / 尾随点计入），与数值级
   * {@link isValidPriceTick}（提交门）并列。规则见 kernel `acceptsHlPriceInput`。
   */
  acceptsPriceInput(raw: string): boolean {
    return acceptsHlPriceInput(raw, this.szDecimals, "spot");
  }

  /** 数量精度门：不受 5 位有效数字约束，纯 `szDecimals` 上限（与 perps `PerpMarket.isValidSizeLot` 同形）。 */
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

  /**
   * 门 2「协议量化」：把价格对齐到合法 HL tick，`side` 必填——buy → floor / sell → ceil。
   *
   * 规整本身不得损害用户：买不比意图贵、卖不比意图便宜（ADR-0134 决策 1）。
   * 写路径与输入回填共用这一个门，两者必须同值。
   */
  roundToValidTick(value: Numeric, side: "buy" | "sell"): string {
    return roundHlPriceTo(safeBN(value), this.szDecimals, side, "spot");
  }

  /**
   * 门 2 的序列化端：断言价已是合法 tick 并返回 wire 串，**不合法直接抛**。
   *
   * infrastructure 层没有 `side`、无从决定方向，故不做规整——规整是 application 层的事
   * （ADR-0134 决策 3）。上游漏规整是 bug，要在开发期炸出来。
   *
   * @throws {RangeError} 价 ≤ 0 或不满足 {@link isValidPriceTick}
   */
  toWirePrice(value: Numeric): string {
    const price = safeBN(value);
    if (price.isLessThanOrEqualTo(0) || !this.isValidPriceTick(price)) {
      throw new RangeError(
        // eslint-disable-next-line quote-format-gate/no-bare-tofixed-display -- 开发者诊断用 RangeError 消息，不是用户展示文本
        `[${this.displayName}] price ${price.toFixed()} is not a valid HL tick; round it with roundToValidTick(value, side) first`,
      );
    }
    return price.toFixed();
  }

  /**
   * Order Book quote-unit 展示：whole USDC、half-up，并为整数部分加千分位。
   *
   * quote **金额**展示归 kernel 四门（ADR-0132）；本方法留在 entity 的唯一理由是**位数是 0 不是 2**
   * ——盘口按整数 quote 币堆量是 HL 官方盘口口径，不是第五种舍位意图。方向与「镜像权威值」门同源
   * （HALF_UP，`docs/spikes/hl-display-rounding/FINDINGS.md`），但不能借道那道门：
   * 门先定到 2dp，再取整就成了双重舍位（0.499 会被印成 `1`）。
   */
  formatOrderBookQuoteValue(value: Numeric): string {
    const rounded = safeBN(value).integerValue(BigNumber.ROUND_HALF_UP);
    return rounded.isZero() ? "0" : withThousands(rounded.toFixed());
  }
}
