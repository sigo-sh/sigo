export type TradingViewTheme = "dark" | "light";

/**
 * K线蜡烛涨/跌色（具体 hex）。由消费方（壳）从配色档解析后注入——widget iframe 隔离、
 * 读不到父页 CSS `--long/--short`，故必须以字面色值经 `overrides` 传入。
 */
export interface CandleColors {
  readonly up: string;
  readonly down: string;
}

/**
 * 持仓线的中立展示形状（零 HL 语义）：开仓价水平线 + 标签。
 * 数值字段一律已格式化字符串——widget 不做金融运算（ADR-0014 / 金融硬规则）。
 */
export interface ChartPositionLine {
  /** 开仓价，已格式化（无千分位，供 setPrice 取数）。 */
  readonly price: string;
  /** 持仓数量 |size|，已格式化。 */
  readonly qty: string;
  /** 未实现 PnL 文案，已格式化（HL 版式 "PNL $X" / "PNL -$X"）。 */
  readonly pnlText: string;
  /** 多空配色基调（决定线色）。 */
  readonly tone: "long" | "short";
  /** 盈亏配色基调（决定 PnL pill 填充色，与方向分离的第二通道）。 */
  readonly pnlTone: "profit" | "loss";
  /** 强平价（已格式化）；HL 未就绪（liq=null）时缺省，不画强平线。 */
  readonly liquidationPrice?: string;
}

/**
 * 挂单线的中立展示形状（零 HL 语义）。一条未成交挂单一条线。
 * 数值已格式化字符串；颜色 tone 按 buy/sell（买绿卖红），label 承载方向文案。
 */
export interface ChartOrderLine {
  /** 稳定 key（挂单 oid 字符串化）。 */
  readonly id: string;
  /** 限价，已格式化（线在图上的纵向位置；无千分位，供 setPrice 取数）。 */
  readonly price: string;
  /** 剩余数量，已格式化；整仓 TP/SL（HL sz="0"）为空串，不挂数量徽章。 */
  readonly qty: string;
  /**
   * 完整标签文案（HL 版式，feature 层拼好，widget 只渲染）：
   * 限价单 `Limit {价} {触发条件}`；触发单 `TP|SL {触发条件，above/below→>/<}`。
   */
  readonly label: string;
  /** 配色基调：买绿 / 卖红。 */
  readonly tone: "buy" | "sell";
  /** 提交或等待确认中的视觉态；由业务壳持有状态机，widget 只负责降权展示。 */
  readonly status?: "pending";
  /** 是否允许拖动改单。具体交易语义由所属 feature 决定。 */
  readonly editable: boolean;
  /** 是否允许从图表线撤单。具体交易语义由所属 feature 决定。 */
  readonly cancellable: boolean;
}

export interface ChartOrderLineMovePayload {
  /** widget 中立 line id；所属 feature 再解析为业务订单。 */
  readonly lineId: string;
  /** TradingView canvas 当前价格，未格式化、未做 HL tick 规整。 */
  readonly rawPrice: number;
}

export interface ChartOrderLineCancelPayload {
  /** widget 中立 line id；所属 feature 再解析为业务订单。 */
  readonly lineId: string;
}

/** TradingView 原生价格轴 Plus Button 点击点（vendor number 仅在边界保留）。 */
export interface ChartQuickOrderPoint {
  readonly rawPrice: number;
  readonly time: number;
  /** 相对 TradingView 容器顶部的锚点，用于把菜单贴到价格轴。 */
  readonly anchorY: number;
}

/** TradingView iframe 工具栏按钮在宿主 viewport 中的菜单锚点。 */
export interface ChartToolbarAnchor {
  readonly left: number;
  readonly top: number;
}

/** 壳请求 TradingView 创建水平线；价格保持字符串直到 vendor API 边界。 */
export interface ChartHorizontalLineRequest {
  readonly id: number;
  readonly time: number;
  readonly price: string;
}

/**
 * 成交标记的中立展示形状（零 HL 语义）。一笔订单一个圆形 B/S 标记
 * （所属 feature 按 oid 聚合 sub-fill 后注入）。走 datafeed marks 通道
 * （圆形 + 字母 + tooltip，同 HL）。
 */
export interface ChartTradeMarker {
  /** 稳定 key（订单 oid 字符串化）。 */
  readonly id: string;
  /** 成交时间，Unix 秒（TV marks 时间单位）。 */
  readonly time: number;
  /** 买/卖：买绿标 B、卖红标 S。 */
  readonly side: "buy" | "sell";
  /** tooltip 文案（方向 / 数量 / 价格，已格式化）。 */
  readonly text: string;
}

/** iframe 内 chrome 的实际占位（容器相对）及弹层可见性。 */
export interface ChartChromeState {
  readonly topInset: number;
  readonly leftInset: number;
  readonly hasOpenOverlay: boolean;
}
