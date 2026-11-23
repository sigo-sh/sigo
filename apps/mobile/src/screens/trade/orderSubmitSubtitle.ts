// 下单按钮副标的判定（SIGLA-774）—— 永续 `OrderActions` 与现货 `SpotOrderForm` 两个面共用，
// 故按落点判据住区块根（两份实现各自渲染，判定只有这一份）。
//
// 稿的规则：副标恒印 **Qty 字段没在用的那个计价**。它在 mobile 比在 web 更必要——数量单位
// 下拉有 base / quote / 保证金三态，「2000 填的是 USDC 还是 2000 个币」在按下去之前只有这里看得出来。
//
// 排版归 `Button` 的 `sub`。判定留在这里：组件文件不要再导出非组件（react-doctor `only-export-components`）。
import { formatOfficialQuote, safeBN, type Numeric } from "@sigla/shared-kernel";

/**
 * 副标文案；`null` = 不印（数量为空 / 非数 / 名义额缺席）。
 *
 * 零金融算术：只比较大小与选路，数值格式化交给传进来的门（HALF_UP 的镜像门 +
 * 各自 market entity 的数量门）。
 */
export function orderSubmitSubtitle({
  orderBasis,
  showsSizeRatio = false,
  size,
  orderValue,
  formatSize,
  base,
  quote,
}: {
  /** 数量输入框当前用的计价：base 数量 / quote 金额 / 保证金金额。 */
  readonly orderBasis: "size" | "value" | "margin";
  /**
   * Qty 框此刻印的是百分比而不是任何一种计价（SIGLA-805 的 % 态，SIGLA-818 改按显示口径判定）。
   * 此时 base 数量在屏上再无第二个落点（名义额还有摘要的 Order Value 行兜底），故副标恒印数量。
   */
  readonly showsSizeRatio?: boolean;
  /** 已解析的 base 数量（内核投影，串型）。 */
  readonly size: string;
  /** 订单名义价值；`null` = 该订单类型不展示或估不出来。 */
  readonly orderValue: Numeric | null;
  readonly formatSize: (size: string) => string;
  /** base 币名（永续取 coin，现货取 pair 的 base）。 */
  readonly base: string;
  /** quote 币名（现货非恒 USDC）。 */
  readonly quote: string;
}): string | null {
  const resolvedSize = safeBN(size);
  // 空 / NaN / 非正：用户还没填完或填了非数，此时印 `≈ 0` 是噪音不是信息。
  if (!resolvedSize.isFinite() || resolvedSize.lte(0)) return null;
  if (showsSizeRatio || orderBasis !== "size") return `≈ ${formatSize(size)} ${base}`;
  if (orderValue === null) return null;
  const resolvedValue = safeBN(orderValue);
  if (!resolvedValue.isFinite() || resolvedValue.lte(0)) return null;
  // 名义额是 px×sz 派生的只读预估、从不进 wire ⇒ 镜像门（HALF_UP，ADR-0132 Addendum），
  // 与摘要 / 确认 sheet 的 Order Value 同口径。
  return `≈ ${formatOfficialQuote(resolvedValue)} ${quote}`;
}
