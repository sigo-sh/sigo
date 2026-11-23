import BigNumber from "bignumber.js";

// 盘口档数推导（SIGLA-591）——平台中立纯函数，无 React。
//
// 两列齐平靠**布局**保证、不靠算术：盘口列高度直接钉成下单卡实测高（`useBookColumnBudget`），
// funding 条 / 头部 / 中缝 / 买卖比条 / grouping 都按内容自然撑高，剩下的高度由两个 `flex-1`
// 档位槽平分。本模块只吃**档位槽的实测高**推档数——不再拿手写的固定区常量做减法：旧做法是
// 「预算 − 手抄的固定区高度」，头尾结构一改常量忘跟，底边就歪（grouping 挪到底部那次即此）。

/**
 * 档位行文字的显式行高（pt）。钉死而非吃字体默认值：长价格（PEPE 等 8 位小数）会触发
 * 缩字号，缩完的自然行高会跟着变矮 —— 行高是本模块推导档数的输入量，必须与币种价格
 * 字符数、系统字体档位全部无关（SIGLA-592 已把盘口内文字统一收进 `BookText`）。
 */
export const BOOK_ROW_LINE_HEIGHT = 14;

/**
 * 文字行高之外留给档位行的上下余白（pt）。**不是任何 padding 类名**——`BookRow` 的高度由
 * `style={{ height }}` 直接钉死，这里只是「21 = 14 文字 + 7 余白」这个构成式的后一项，
 * 写成加法是为了改字号时一眼看出余白还剩多少。
 */
const ROW_VERTICAL_SPACE = 7;

/** 单档行的显式总高（pt）= 设计稿 `BookRow` 的 `height: 21`。 */
export const BOOK_ROW_HEIGHT = BOOK_ROW_LINE_HEIGHT + ROW_VERTICAL_SPACE;

/**
 * 中缝盒与买卖比条行的显式高（pt）——就绪态与骨架**两处同钉**，不是推导档数的输入。
 *
 * 两态共用同一个槽高状态（骨架量到的槽高喂给就绪态首帧，反之亦然），故两态档位槽以外的
 * 部件必须逐 pt 同高，否则切 grouping 时档数会在边界上跳一档。自然高靠不住：就绪态中缝
 * 是 baseline 对齐的文字（实测比构成式高约 1.1pt），骨架是居中色块；钉死盒高由布局保证相等。
 * - 中缝 34 = 15pt 最新价显式行高 20 + `py-[5px]`×2 + 上下边框，再留 ~1pt 给 baseline 对齐
 *   （外边距 `my-[3px]` 不在盒高内）
 * - 比条行 16 = 12pt 比例文字的自然行高（`mt-2.5` 不在盒高内）
 */
export const BOOK_SEAM_BOX_HEIGHT = 34;
export const BOOK_RATIO_ROW_HEIGHT = 16;

/**
 * 单侧档数下限 1：严格齐平优先——小屏槽放不下时宁可只剩 1 档（槽 `overflow-hidden` 裁切），
 * 也不让盘口列比下单卡长。
 */
export const BOOK_MIN_SIDE_DEPTH = 1;

/**
 * 单侧档数上限 10。协议供给是每侧 20 档——HL WS `l2Book` 慢档
 * `fast: boolean (5 levels if fast, 20 levels if slow)`，见
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
 * ——所以每侧 10 稳稳落在供给内（协议还留了一倍余量），订阅参数不动（保持慢档、不启用
 * `fast`）。上限取 10 而非协议上限 20 是产品选择：再多档在 152pt 宽的手机盘口已读不动。
 */
export const BOOK_MAX_SIDE_DEPTH = 10;

/**
 * 行距最多比标称值拉长多少（比例）。`floor` 后槽里总会剩一截余高，摊回行距让档位铺满槽；
 * 封顶 25% 是防档数被上限夹住（大屏）时把行拉得离谱——剩下的留白落在远离中缝的一端。
 */
const MAX_ROW_STRETCH = 0.25;

/**
 * 由档位槽实测高推导**单侧**档数。asks / bids 两槽同为 `flex-1`、同在一列，高度必然相等，
 * 故各算各的也天然对称，不需要「总档数取偶」。
 */
export function resolveSideDepth({
  slotHeight,
  rowHeight,
  min,
  max,
}: {
  readonly slotHeight: number;
  readonly rowHeight: number;
  readonly min: number;
  readonly max: number;
}): number {
  if (!Number.isFinite(rowHeight) || rowHeight <= 0) return min;
  if (!Number.isFinite(slotHeight) || slotHeight <= 0) return min;
  return Math.min(max, Math.max(min, Math.floor(slotHeight / rowHeight)));
}

/**
 * 档数定下来后的实际行距（pt）：把 `floor` 剩下的余高平摊回每一行，让档位铺满槽。
 * 只拉长不压缩——挤行会破坏 SIGLA-592 钉死的文字行高。
 *
 * 不构成循环依赖：档数先由标称行距算定，再单向把余高摊回，不会反过来改档数。
 */
export function resolveSideRowHeight({
  slotHeight,
  sideDepth,
  nominalRowHeight,
}: {
  readonly slotHeight: number;
  readonly sideDepth: number;
  readonly nominalRowHeight: number;
}): number {
  if (sideDepth <= 0 || !Number.isFinite(nominalRowHeight) || nominalRowHeight <= 0) {
    return nominalRowHeight;
  }
  if (!Number.isFinite(slotHeight)) return nominalRowHeight;
  const exact = slotHeight / sideDepth;
  if (exact <= nominalRowHeight) return nominalRowHeight;
  const capped = Math.min(exact, nominalRowHeight * (1 + MAX_ROW_STRETCH));
  // 截到 0.01pt：同一输入恒得同一行距，免得浮点尾差让 layout 抖。
  // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- layout 行距截到 0.01pt，不是金额展示
  return new BigNumber(capped).decimalPlaces(2, BigNumber.ROUND_DOWN).toNumber();
}
