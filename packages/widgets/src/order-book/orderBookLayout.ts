export const ORDER_BOOK_ITEM_HEIGHT = 23;
export const ORDER_BOOK_ROW_GAP = 2;
export const ORDER_BOOK_VISIBLE_LEVELS_PER_SIDE = 11;
export const ORDER_BOOK_SIDE_BY_SIDE_LEVELS_PER_SIDE = 15;
export const ORDER_BOOK_STACKED_FALLBACK_LEVELS_PER_SIDE = 7;

/** `OrderBookHeader` 的实渲高度：pt-2(8) + 28px 控件行（SelectTrigger sm）+ gap-1(4) + 列头行（py-1 + 16）。 */
const ORDER_BOOK_HEADER_HEIGHT = 64;
/** Tab 档 `OrderBookPanel` 的 tab 行实渲高度：mt-2(8) + 26px 布局菜单按钮（Tabs 根 gap-0，不再垫 8px）。 */
const ORDER_BOOK_PANEL_TABS_HEIGHT = 34;
/** Stacked / Large 各自 pane 标题行的高度——布局算术与实际渲染同源，避免两处各写一个魔数。 */
export const ORDER_BOOK_STACKED_PANE_HEADER_HEIGHT = 44;
export const ORDER_BOOK_LARGE_PANE_HEADER_HEIGHT = 38;
/** Trades 至少要留出列头与一行数据，Stacked 收放档位时不能吃掉这块。 */
export const ORDER_BOOK_STACKED_TRADES_MIN_HEIGHT = 110;
/** 高度极端不足时仍保持对称买卖档 + Spread，而不是把 Trades 挤没。 */
const MIN_LEVELS_PER_SIDE = 1;

export function calculateOrderBookStackHeight(levelsPerSide: number): number {
  const rowCount = levelsPerSide * 2 + 1;
  return rowCount * ORDER_BOOK_ITEM_HEIGHT + (rowCount - 1) * ORDER_BOOK_ROW_GAP;
}

export const ORDER_BOOK_STACK_HEIGHT = calculateOrderBookStackHeight(
  ORDER_BOOK_VISIBLE_LEVELS_PER_SIDE,
);

/** 无外层 tabs 的 Order Book 必须完整容纳列头与固定档位栈。 */
export const ORDER_BOOK_MIN_HEIGHT = ORDER_BOOK_HEADER_HEIGHT + ORDER_BOOK_STACK_HEIGHT;

/**
 * 行情槽默认高度：Tab 与 Large 两档都刚好放下 11+11——取两者标题行里更高的那条（Tab 的 tab 行
 * 比 Large 的 pane 标题行矮，只按 Tab 算会让 Large 在默认高度下少一档）。
 * 下限仍由布局的 minHeight=300 管，拖矮后 Tab 按实测高度收档。
 */
export const ORDER_BOOK_PANEL_MIN_HEIGHT =
  Math.max(ORDER_BOOK_PANEL_TABS_HEIGHT, ORDER_BOOK_LARGE_PANE_HEADER_HEIGHT) +
  ORDER_BOOK_MIN_HEIGHT;

export interface OrderBookLayout {
  readonly showItemLen: number;
  readonly itemHeight: number;
  readonly rowGap: number;
}

export const ORDER_BOOK_LAYOUT: OrderBookLayout = {
  showItemLen: ORDER_BOOK_VISIBLE_LEVELS_PER_SIDE,
  itemHeight: ORDER_BOOK_ITEM_HEIGHT,
  rowGap: ORDER_BOOK_ROW_GAP,
};

function clampLevelsPerSide(levels: number): number {
  return Math.max(MIN_LEVELS_PER_SIDE, Math.min(ORDER_BOOK_VISIBLE_LEVELS_PER_SIDE, levels));
}

/** Stacked 给 Trades 留出表头与可用行后，用剩余高度对称展示买卖档。 */
export function calculateStackedOrderBookLevels(availableHeight: number | undefined): number {
  if (availableHeight === undefined || availableHeight <= 0) {
    return ORDER_BOOK_STACKED_FALLBACK_LEVELS_PER_SIDE;
  }

  const fixedHeight =
    ORDER_BOOK_STACKED_PANE_HEADER_HEIGHT * 2 +
    ORDER_BOOK_HEADER_HEIGHT +
    ORDER_BOOK_STACKED_TRADES_MIN_HEIGHT +
    ORDER_BOOK_ITEM_HEIGHT;
  const heightPerLevelPair = (ORDER_BOOK_ITEM_HEIGHT + ORDER_BOOK_ROW_GAP) * 2;
  return clampLevelsPerSide(Math.floor((availableHeight - fixedHeight) / heightPerLevelPair));
}

/**
 * Stacked 下盘口 pane 的整块高度（含 pane 表头）；剩余高度全部归 Trades。
 * 入参与 `calculateStackedOrderBookLevels` 同为可用高度，档数在内部派生——
 * 调用方就没有「档数与 pane 高度各算各的」这条走岔的路。
 */
export function calculateStackedOrderBookPaneHeight(availableHeight: number | undefined): number {
  return (
    ORDER_BOOK_STACKED_PANE_HEADER_HEIGHT +
    calculateOrderBookHeight(calculateStackedOrderBookLevels(availableHeight))
  );
}

/**
 * Tab 档位区（jojo 稿：固定 11 档 × 23px 行）：行高恒 23px、档数封顶 11，容器更高时多余高度留空，
 * 不加档也不拉伸行；放不下 11 对时按整行对称减档，不压扁行、不裁半行。
 */
export function fitOrderBookStack(stackHeight: number | undefined): OrderBookLayout {
  if (stackHeight === undefined || stackHeight <= 0) {
    return ORDER_BOOK_LAYOUT;
  }

  const heightPerLevelPair = (ORDER_BOOK_ITEM_HEIGHT + ORDER_BOOK_ROW_GAP) * 2;
  const showItemLen = clampLevelsPerSide(
    Math.floor((stackHeight - ORDER_BOOK_ITEM_HEIGHT) / heightPerLevelPair),
  );

  return { ...ORDER_BOOK_LAYOUT, showItemLen };
}

/** Large 左右并排，盘口同样按分到的高度收放，封顶仍是固定 11 档。 */
export function calculateLargeOrderBookLevels(availableHeight: number | undefined): number {
  if (availableHeight === undefined || availableHeight <= 0) {
    return ORDER_BOOK_VISIBLE_LEVELS_PER_SIDE;
  }

  const fixedHeight =
    ORDER_BOOK_LARGE_PANE_HEADER_HEIGHT + ORDER_BOOK_HEADER_HEIGHT + ORDER_BOOK_ITEM_HEIGHT;
  const heightPerLevelPair = (ORDER_BOOK_ITEM_HEIGHT + ORDER_BOOK_ROW_GAP) * 2;
  return clampLevelsPerSide(Math.floor((availableHeight - fixedHeight) / heightPerLevelPair));
}

export function calculateOrderBookHeight(levelsPerSide: number): number {
  return ORDER_BOOK_HEADER_HEIGHT + calculateOrderBookStackHeight(levelsPerSide);
}

/** hover 累计高亮块覆盖 n 行连同它们之间的行距，否则末尾会短 (n-1)×rowGap。 */
export function calculateOrderBookHoverHeight(
  highlightCount: number,
  itemHeight: number = ORDER_BOOK_ITEM_HEIGHT,
  rowGap: number = ORDER_BOOK_ROW_GAP,
): number {
  if (highlightCount <= 0) return 0;
  return highlightCount * itemHeight + (highlightCount - 1) * rowGap;
}
