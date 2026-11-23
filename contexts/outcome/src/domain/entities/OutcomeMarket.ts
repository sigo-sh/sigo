/**
 * OutcomeMarket — Outcome（HIP-4 预测市场）市场读投影 Entity。
 *
 * 镜像 spot `SpotMarket`、**不复用**（跨 context 铁律 + 差异够大：双 coin / quoteToken /
 * 价 clamp 0~1 / szDecimals 不来自 spotMeta，见 ADR-0031）。价精度复用 shared-kernel/price
 * 的 spot 变体（`type="spot"`），外加 clamp 到 (0,1)——outcome 价 = 概率，区间 0~1。
 *
 * 数据源：`outcomeMeta`（name/quoteToken）＋ allMids/l2Book（价）；`szDecimals` / `minNotional`
 * 当前 endpoint 未给出，使用实测校准的契约（OUTCOME_SZ_DECIMALS / OUTCOME_MIN_NOTIONAL）。
 * 实例仍携自身 szDecimals；未来有真实逐市场 metadata 时由投影注入，不从 spotMeta 猜测。
 */
import BigNumber from "bignumber.js";

import {
  floorHlSizeToLot,
  formatHlDisplayPrice,
  formatHlPrice,
  formatHlSize,
  hlPriceScaleDecimals,
  isValidHlPriceTick,
  roundHlPriceTo,
  safeBN,
  withThousands,
  type Numeric,
} from "@sigla/shared-kernel/server";

import { outcomeSideIndex, type OutcomeSide } from "../value-objects/OutcomeSide";

/**
 * outcome 合约 size 小数位 = 0（整数 shares）。SIGLA-1386 校准：HL `/exchange` 对非整数 `s`
 * （20.5 / 14.6）回 `Order has invalid size.`，官方前端 Size 框只收整数（证据见
 * `.scratch/parity-audit/2026-10-09-outcomes-trade/`）；此前 spike 的 1 位小数占位已证伪。
 * SIGLA-1381：三市场 × 两侧的整数/小数签名探针再次验证，见
 * `docs/spikes/outcome-lot-budget/FINDINGS.md`。这是当前契约，不宣称 metadata 已提供精度。
 */
export const OUTCOME_SZ_DECIMALS = 0;

/**
 * 最小名义价值（quoteToken）。已校准：HL `/exchange` 对 outcome asset 的拒单原文为
 * 「Order must have minimum value of 1 USDC」（SIGLA-1382 实测，$7.50 挂单被接受、
 * 远低于 1 的订单被拒），非此前占位的 10（与 spot $10 同口径的保守猜测，已证伪）。
 */
export const OUTCOME_MIN_NOTIONAL = 1;

/** clamp 下/上界须为合法 tick 且严格落在 (0,1)。 */
const OUTCOME_PRICE_MIN = new BigNumber("0.0001");
const OUTCOME_PRICE_MAX = new BigNumber("0.9999");
/** 限价步进器的一步 = 1¢（价 = 概率，1¢ = 0.01 quoteToken / 份）。 */
const OUTCOME_PRICE_STEP = new BigNumber("0.01");

export interface OutcomeMarketFields {
  /** HL outcome 整数 ID，如 7003。 */
  readonly outcomeId: number;
  /** slot 名称，如 "Akami"、"Saudi Arabia"。份额单位显示用。 */
  readonly name: string;
  /** 所属赛事名（用于 UI 展示 / toast）。 */
  readonly questionName: string;
  /** 报价币种名（USDC / USDH，来自 outcomeMeta）。 */
  readonly quoteToken: string;
  /** size 小数位（默认 OUTCOME_SZ_DECIMALS，可注入）。 */
  readonly szDecimals: number;
  /** 最小名义价值（quoteToken，默认 OUTCOME_MIN_NOTIONAL，可注入）。 */
  readonly minNotional: number;
}

export class OutcomeMarket implements OutcomeMarketFields {
  readonly outcomeId: number;
  readonly name: string;
  readonly questionName: string;
  readonly quoteToken: string;
  readonly szDecimals: number;
  readonly minNotional: number;

  constructor(fields: OutcomeMarketFields) {
    this.outcomeId = fields.outcomeId;
    this.name = fields.name;
    this.questionName = fields.questionName;
    this.quoteToken = fields.quoteToken;
    this.szDecimals = fields.szDecimals;
    this.minNotional = fields.minNotional;
  }

  /** 指定 side 的 HL coin 标识（`#{outcomeId*10 + sideIndex}`）。 */
  coinFor(side: OutcomeSide): string {
    return "#" + String(this.outcomeId * 10 + outcomeSideIndex(side));
  }

  get yesCoin(): string {
    return this.coinFor("yes");
  }

  get noCoin(): string {
    return this.coinFor("no");
  }

  /** spotClearinghouseState.balances[].token 主键（= outcomeId*10 + sideIndex）。 */
  tokenIdFor(side: OutcomeSide): number {
    return this.outcomeId * 10 + outcomeSideIndex(side);
  }

  /** 下单 action `a` 字段 = `1e8 + outcomeId*10 + sideIndex`（HL asset-ids）。 */
  assetIdFor(side: OutcomeSide): number {
    return 100_000_000 + this.outcomeId * 10 + outcomeSideIndex(side);
  }

  /** 把价钳到合法区间 [0.0001, 0.9999]（outcome 价 = 概率，0~1 开区间）。 */
  clampPrice(value: Numeric): BigNumber {
    const v = safeBN(value);
    if (v.isNaN()) return OUTCOME_PRICE_MIN;
    return BigNumber.maximum(OUTCOME_PRICE_MIN, BigNumber.minimum(OUTCOME_PRICE_MAX, v));
  }

  // ---------------------------------------------------------------------------
  // price 三门（ADR-0134，决策 5 补齐 outcome 的量化门）：镜像权威值 / 协议量化
  // ——**全部零可选参数**，门名与 perps `PerpMarket` / spot `SpotMarket` 同名同向。
  // outcome 额外在两门入口先 clamp 到 (0,1)：价 = 概率，越界值没有可提交形态。
  // ---------------------------------------------------------------------------

  /**
   * 门 1「镜像权威值」：只读展示 HL 权威价，方向恒 `ROUND_HALF_UP`（HL spot 价规则：
   * 5 sig figs + `8 - szDecimals` 位），先 clamp 到 (0,1)。
   *
   * 方向由 `docs/spikes/hl-display-rounding/FINDINGS.md` 实测背书；会真挂上链的价走
   * {@link roundToValidTick}。
   */
  formatOfficialPrice(value: Numeric): string {
    return formatHlPrice(this.clampPrice(value), this.szDecimals, "spot", BigNumber.ROUND_HALF_UP);
  }

  /**
   * 同 {@link formatOfficialPrice}，整数部分加千分位（UI 展示用；outcome 价 <1 实际无千分位，
   * 保持与 spot 一致 API）。
   */
  formatOfficialPriceFormatted(value: Numeric): string {
    return withThousands(this.formatOfficialPrice(value));
  }

  /** 官方盘口概率列恒为五位；这是显示口径，协议精度仍由各价格门裁决。 */
  formatOfficialPriceFormattedForDisplay(value: Numeric): string {
    return withThousands(safeBN(this.formatOfficialPrice(value)).toFixed(5));
  }

  /** 图表价格轴小数位：按参考价取 5 sig figs 与 spot 小数位上限中更严者。 */
  priceScaleDecimals(referencePrice?: Numeric | null): number {
    return hlPriceScaleDecimals(referencePrice, this.szDecimals, "spot");
  }

  /**
   * 持仓 Entry / Mark Price 的只读展示：固定 5 位小数，单次 HALF_UP（官方 `'outcome'` 精度分支，
   * SIGLA-1449）——不走 {@link formatOfficialPrice} 的 spot 5 sig-figs 截位规则，两者数值来源
   * 不同（下单面板读盘口价，本方法读持仓估值 mark/entry）。不 clamp：入参已由
   * `projectOutcomePositions` 保证落在 (0,1)。
   */
  formatPositionPrice(value: Numeric): string {
    return formatHlDisplayPrice(safeBN(value), this.szDecimals, "outcome");
  }

  /**
   * 门 2「协议量化」：把价格对齐到合法 HL tick，`side` 必填——buy → floor / sell → ceil。
   *
   * 规整本身不得损害用户：买不比意图贵、卖不比意图便宜（ADR-0134 决策 1）。
   * 先 clamp 到 (0,1) 再规整，故返回值恒满足 {@link isValidPriceTick}。
   */
  roundToValidTick(value: Numeric, side: "buy" | "sell"): string {
    return roundHlPriceTo(this.clampPrice(value), this.szDecimals, side, "spot");
  }

  /**
   * 门 2 的序列化端：断言价已是合法 tick 并返回 wire 串，**不合法直接抛**（不 clamp、不规整）。
   *
   * infrastructure 层没有 `side`、无从决定方向，故不做规整——规整是 application 层的事
   * （ADR-0134 决策 3）。上游漏规整是 bug，要在开发期炸出来。
   *
   * @throws {RangeError} 价不满足 {@link isValidPriceTick}（含落到 (0,1) 之外）
   */
  toWirePrice(value: Numeric): string {
    const price = safeBN(value);
    if (!this.isValidPriceTick(price)) {
      throw new RangeError(
        // eslint-disable-next-line quote-format-gate/no-bare-tofixed-display -- 开发者诊断用 RangeError 消息，不是用户展示文本
        `[outcome ${this.outcomeId}] price ${price.toFixed()} is not a valid HL tick; round it with roundToValidTick(value, side) first`,
      );
    }
    return price.toFixed();
  }

  // --- 迁移期转发壳（ADR-0134「落地序」，由 SIGLA-744 / 747 消化后删除）----------
  // 方向固定在改造前的 ROUND_FLOOR、零可选参：本票只定形门，不替 callsite 判意图。

  /**
   * @deprecated 方向不具名的旧门。按意图迁移——只读展示走 {@link formatOfficialPrice}，
   * 写路径走 {@link roundToValidTick}（side 必填），序列化走 {@link toWirePrice}。
   */
  formatPrice(value: Numeric): string {
    return formatHlPrice(this.clampPrice(value), this.szDecimals, "spot", BigNumber.ROUND_FLOOR);
  }

  /** @deprecated 见 {@link formatPrice}；展示面改走 {@link formatOfficialPriceFormatted}。 */
  formatPriceFormatted(value: Numeric): string {
    return withThousands(this.formatPrice(value));
  }

  formatSize(value: Numeric): string {
    return formatHlSize(safeBN(value), this.szDecimals);
  }

  /**
   * 展示用份额格式化（**不抛错**；补齐 `szDecimals`，sub-lot → 补零后的 0）。
   *
   * 与 {@link formatSize} 同截断规则，但 formatSize 面向**订单提交**（0 抛 RangeError）；
   * 本方法面向**渲染**（挂单 / 持仓等逐行展示），避免某行份额截断为 0 时整页崩溃。
   * 镜像 spot `SpotMarket.formatSizeForDisplay` 与 perps `PerpMarket.formatSizeForDisplay`。
   */
  formatSizeForDisplay(value: Numeric): string {
    return floorHlSizeToLot(safeBN(value), this.szDecimals).toFixed(this.szDecimals);
  }

  /**
   * 限价步进 ±1¢（0.01）：在 `from` 上加减一步后走 {@link roundToValidTick}（clamp + 按 side 规整），
   * 故结果恒为可提交的合法 tick；`from` 为空或非数字按 0 起步（再经 clamp）。
   */
  stepPrice(from: Numeric, direction: 1 | -1, side: "buy" | "sell"): string {
    const base = safeBN(from);
    return this.roundToValidTick(base.plus(OUTCOME_PRICE_STEP.times(direction)), side);
  }

  /** 限价合法性：严格落在 (0,1) 且对齐 HL spot tick。 */
  isValidPriceTick(value: Numeric): boolean {
    const v = safeBN(value);
    if (v.isNaN() || v.lte(0) || v.gte(1)) return false;
    return isValidHlPriceTick(v, this.szDecimals, "spot");
  }
}
