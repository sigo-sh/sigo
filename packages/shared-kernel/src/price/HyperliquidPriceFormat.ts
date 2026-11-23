/**
 * Hyperliquid 全局价格 / 数量格式规则的纯函数实现（domain value-object）。
 *
 * 协议规则（HL 官方 docs https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size）：
 * - Prices have up to 5 significant figures
 * - Prices have at most `(MAX_DECIMALS - szDecimals)` decimal places, where
 *   `MAX_DECIMALS = 6` for perps and `8` for spot
 * - **Integer prices are always allowed regardless of significant figures**
 *   (e.g. `400000` is always allowed; `4000.0` is allowed for BTC even though
 *    it has 5 sig figs)
 * - Sizes are truncated to `szDecimals` decimal places
 *
 * 设计原则：
 * - Domain 自己拥有 HL 协议规则的实现（HL 即本仓库的领域语言），不依赖 SDK
 * - 单元测试以 HL docs examples 为 ground truth；额外的 parity 测试把
 *   `@nktkas/hyperliquid` SDK 的输出当作 oracle 跑 ~30 个 fixture 对账
 * - 所有 `*Hl*` 函数纯输入 → 字符串输出，无副作用
 */
import BigNumber from "bignumber.js";

export type MarketType = "perp" | "spot";

const PERP_MAX_DECIMALS = 6;
const SPOT_MAX_DECIMALS = 8;
const PRICE_SIG_FIGS = 5;

function maxDecimalsFor(type: MarketType, szDecimals: number): number {
  return Math.max(0, (type === "perp" ? PERP_MAX_DECIMALS : SPOT_MAX_DECIMALS) - szDecimals);
}

/**
 * 该市场价格允许的最大小数位（`MAX_DECIMALS - szDecimals`，floor 到 0）。
 *
 * 只给规则的一半——小数位上限（固定，仅随交易对配置）。另一半 5 sig figs 随价格量级浮动，
 * 需 {@link hlPriceScaleDecimals}（喂当前价）才能算全。价格未知时用本 helper 兜底。
 */
export function hlPriceMaxDecimals(szDecimals: number, type: MarketType = "perp"): number {
  return maxDecimalsFor(type, szDecimals);
}

/**
 * 只读价格 / 图表价格轴的**展示小数位**，按原值量级与小数位上限取更严：
 * `min(MAX_DECIMALS - szDecimals, 「5 sig figs 在 referencePrice 量级下允许的小数位」)`。
 *
 * 对齐官方图表：ETH（szDecimals=4）价 ~1743 时 → `min(2, 1) = 1` 位（`1743.2`），而非固定 2 位。
 * 5 sig figs 允许的小数位 = `4 - floor(log10|price|)`（即 `4 - BigNumber.e`）。
 * 这里只决定小数位，整数位完整保留，不按协议规则舍到 5 sig figs。
 *
 * referencePrice 通常传当前 mark/mid；同量级内该结果稳定，跨量级（越过 10 的幂）靠壳重建 widget。
 * 价格缺省 / 非法（未加载）时回退到纯小数位上限 {@link hlPriceMaxDecimals}。
 * outcome 图表展示固定 5 位；不参与 perp/spot 撮合精度规则。
 */
export function hlPriceScaleDecimals(
  referencePrice: string | number | BigNumber | null | undefined,
  szDecimals: number,
  type: MarketType | "outcome" = "perp",
): number {
  if (type === "outcome") return 5;
  const maxDp = maxDecimalsFor(type, szDecimals);
  if (referencePrice === null || referencePrice === undefined) return maxDp;
  const bn = toBn(referencePrice);
  if (!bn.isFinite() || bn.isZero() || bn.e === null) return maxDp;
  const sigFigDp = Math.max(0, PRICE_SIG_FIGS - 1 - bn.e);
  return Math.min(maxDp, sigFigDp);
}

function toBn(value: string | number | BigNumber): BigNumber {
  return BigNumber.isBigNumber(value) ? value : new BigNumber(value);
}

/**
 * 官方只读价格展示：按原值量级定小数位，单次 HALF_UP 舍入并保留整数位。
 * 展示规则来自官方 testnet bundle 的 z3；舍入方向实测见 hl-display-rounding/FINDINGS.md。
 * `type="outcome"` 恒固定 5 位小数（{@link hlPriceScaleDecimals} 该分支忽略 szDecimals/量级），
 * 供 outcome 持仓 Entry/Mark Price 等场景（SIGLA-1449）；不参与 perp/spot 撮合精度规则。
 *
 * @throws {TypeError} 输入无法解析为合法数值
 * @throws {RangeError} 非零输入按展示精度舍入后变为 0
 */
export function formatHlDisplayPrice(
  value: string | number | BigNumber,
  szDecimals: number,
  type: MarketType | "outcome" = "perp",
): string {
  const bn = toBn(value);
  if (bn.isNaN()) throw new TypeError("Invalid number format");

  const result = bn.toFixed(hlPriceScaleDecimals(bn, szDecimals, type), BigNumber.ROUND_HALF_UP);
  if (!bn.isZero() && toBn(result).isZero()) {
    throw new RangeError("Price is too small and was rounded to 0");
  }
  return result;
}

/**
 * 按 HL 全局价格规则格式化（默认 floor 截断；派生展示值可显式传 rounding）。
 *
 * @throws {TypeError} 输入无法解析为合法数值
 * @throws {RangeError} 非零输入经规则截断后变为 0
 */
export function formatHlPrice(
  value: string | number | BigNumber,
  szDecimals: number,
  type: MarketType = "perp",
  rounding: BigNumber.RoundingMode = BigNumber.ROUND_FLOOR,
): string {
  return applyHlPriceRule(value, szDecimals, type, rounding);
}

/**
 * 按 HL 大小规则格式化（truncate 到 `szDecimals` 位）。
 *
 * @throws {TypeError} 输入无法解析为合法数值
 * @throws {RangeError} 非零输入经截断后变为 0
 */
export function formatHlSize(value: string | number | BigNumber, szDecimals: number): string {
  const bn = toBn(value);
  if (bn.isNaN()) throw new TypeError("Invalid number format");

  const result = bn.decimalPlaces(Math.max(0, szDecimals), BigNumber.ROUND_FLOOR);

  // 与 SDK 行为对齐：HL 不接受 0 size 订单，任何 zero 结果（包括合法 "0" 输入）都抛错
  if (result.isZero()) {
    throw new RangeError("Size is too small and was truncated to 0");
  }
  return result.toFixed();
}

/**
 * 校验给定价格是否满足 HL 全局价格规则（无副作用、不抛错）。
 */
export function isValidHlPriceTick(
  value: string | number | BigNumber,
  szDecimals: number,
  type: MarketType = "perp",
): boolean {
  const bn = toBn(value);
  if (bn.isNaN()) return false;
  // 协议层不允许 0 价格，但保留「整数永远合法」语义；调用方需自行检查 > 0
  if (bn.isInteger()) return true;

  const dp = bn.decimalPlaces();
  if (dp === null) return false;
  const sf = bn.sd(false);

  return dp <= maxDecimalsFor(type, szDecimals) && sf <= PRICE_SIG_FIGS;
}

const PRICE_INPUT_PATTERN = /^\d*\.?\d*$/;
const NON_ZERO_DECIMAL_DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

/**
 * 价格输入框的**编辑态字符串**能否留在框里（无副作用、不抛错）——键入接纳门，不是提交门。
 *
 * 与 {@link isValidHlPriceTick} 并列而非替代：后者判**数值**（`1.50` 与 `1.5` 是同一个价，
 * 提交门要的就是这个语义）；本函数判**键入串**，数值级判定看不见的两种形态由这里拦：
 * - 尾随零：小数段长度（含尾随零）≤ `MAX_DECIMALS - szDecimals`。SOL perp 逐键 `0.0000001`
 *   停在 `0.0000`，与 HL 官方前端一致
 * - 尾随点：仅当后面至少还能合法接一个非零小数时接受。`12345.` / `99999999.` 之后接不了任何
 *   非零小数（整数部分已满 5 sig figs），留着就是编辑死路
 *
 * 空串 / 单独 `.` 是输入中间态，恒放行。非 `[0-9.]` 字符（含 `-` / 科学计数法）恒拒。
 */
export function acceptsHlPriceInput(
  raw: string,
  szDecimals: number,
  type: MarketType = "perp",
): boolean {
  if (raw === "" || raw === ".") return true;
  if (!PRICE_INPUT_PATTERN.test(raw)) return false;
  if (raw.endsWith(".")) {
    return NON_ZERO_DECIMAL_DIGITS.some((digit) =>
      acceptsHlPriceInput(`${raw}${digit}`, szDecimals, type),
    );
  }
  const dot = raw.indexOf(".");
  const fractionLength = dot === -1 ? 0 : raw.length - dot - 1;
  if (fractionLength > maxDecimalsFor(type, szDecimals)) return false;
  return isValidHlPriceTick(raw, szDecimals, type);
}

const SIZE_INPUT_PATTERN = /^\d*\.?\d*$/;

/**
 * 数量输入框的**编辑态字符串**能否留在框里（无副作用、不抛错）——键入接纳门，与
 * {@link acceptsHlPriceInput} 对偶，与数值级提交门 {@link isValidHlSizeLot} 并列。
 *
 * 数值级判定看不见的形态由这里拦（BigNumber 下 `"1."` 的 dp = 0、`"1.00"` 的 dp = 0）：
 * - 小数点：仅当 `szDecimals > 0` 才接受（含单独 `.` 与尾随 `.`）。`szDecimals = 0` 时不存在
 *   任何合法小数，`.` 是编辑死路，官方前端同样逐键拒绝
 * - 尾随零：小数段长度（含尾随零）≤ `szDecimals`
 *
 * 空串恒放行。非 `[0-9.]` 字符（含 `-` / 科学计数法）恒拒。
 */
export function acceptsHlSizeInput(raw: string, szDecimals: number): boolean {
  if (raw === "") return true;
  if (!SIZE_INPUT_PATTERN.test(raw)) return false;
  const dot = raw.indexOf(".");
  if (dot === -1) return true;
  if (szDecimals <= 0) return false;
  return raw.length - dot - 1 <= szDecimals;
}

/**
 * 按 buy/sell 方向把价格对齐到最近的合法 HL tick。
 *
 * - `side="buy"` → 向下取整（floor），保证结果 ≤ value
 * - `side="sell"` → 向上取整（ceil），保证结果 ≥ value
 *
 * 整数 value 永远合法，直接归一化返回。
 *
 * @throws {RangeError} 非零输入经规则截断后变为 0
 */
export function roundHlPriceTo(
  value: string | number | BigNumber,
  szDecimals: number,
  side: "buy" | "sell",
  type: MarketType = "perp",
): string {
  const mode = side === "buy" ? BigNumber.ROUND_FLOOR : BigNumber.ROUND_CEIL;
  return applyHlPriceRule(value, szDecimals, type, mode);
}

/**
 * 把 size 向下截断到 `szDecimals` lot，返回 BigNumber（无副作用、**不抛错**；sub-lot → 0）。
 *
 * 与 {@link formatHlSize} 同一截断规则，但区别在于：formatHlSize 面向**订单提交**，
 * 任何 zero 结果都抛（HL 拒绝 0 size 单）；本函数面向**展示 / 可提交守卫**，
 * 允许返回 0，让调用方据此显示 "0" 并禁用提交，而不是渲染期崩溃。
 * NaN 输入归一为 0（调用方通常已 safeBN 守卫）。
 */
export function floorHlSizeToLot(
  value: string | number | BigNumber,
  szDecimals: number,
): BigNumber {
  const bn = toBn(value);
  if (bn.isNaN()) return new BigNumber(0);
  return bn.decimalPlaces(Math.max(0, szDecimals), BigNumber.ROUND_FLOOR);
}

/**
 * 校验给定 size 是否对齐到 `szDecimals` lot（无副作用、不抛错）。
 */
export function isValidHlSizeLot(value: string | number | BigNumber, szDecimals: number): boolean {
  const bn = toBn(value);
  if (bn.isNaN()) return false;
  const dp = bn.decimalPlaces();
  if (dp === null) return false;
  return dp <= Math.max(0, szDecimals);
}

function applyHlPriceRule(
  value: string | number | BigNumber,
  szDecimals: number,
  type: MarketType,
  rounding: BigNumber.RoundingMode,
): string {
  const bn = toBn(value);
  if (bn.isNaN()) throw new TypeError("Invalid number format");

  // 整数永远合法（任意位数 / 任意 sig figs）
  if (bn.isInteger()) return bn.toFixed();

  // 1) 先按 (MAX_DECIMALS - szDecimals) 截位小数
  const maxDp = maxDecimalsFor(type, szDecimals);
  let result = bn.decimalPlaces(maxDp, rounding);

  // 2) 再按 5 sig figs 截位
  result = result.precision(PRICE_SIG_FIGS, rounding);

  if (result.isZero() && !bn.isZero()) {
    throw new RangeError("Price is too small and was truncated to 0");
  }
  return result.toFixed();
}
