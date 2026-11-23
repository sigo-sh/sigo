/**
 * 图表叠加层（持仓线 / 强平线 / 挂单线 / TP-SL 线）的命令式 applier —— TradingView vendor 边界。
 *
 * 把中立 props（ChartPositionLine + ChartOrderLine[]）拍平成统一 specs（按 id keying），
 * 经 {@link reconcileLines} 纯 diff 出 ops，再调 vendor 的持仓线或订单线 API
 * 增删改。本文件触碰 vendor 实例，靠 fake adapter 覆盖关键交互；上游映射另走纯测。
 */
import BigNumber from "bignumber.js";

import type {
  IChartWidgetApi,
  IOrderLineAdapter,
  IPositionLineAdapter,
} from "@sigla/charting-library";

import type {
  ChartOrderLine,
  ChartOrderLineCancelPayload,
  ChartOrderLineMovePayload,
  ChartPositionLine,
} from "../types";
import { reconcileLines, type LineSpec } from "./reconcileLines";

// 叠加层配色对齐蜡烛 up/down（widgetOptions），三主题一致。canvas 绘制不能用 CSS class。
const GREEN = "#1ec490";
const RED = "#ee4f5b";
const GREEN_PENDING = "#1ec49099";
const RED_PENDING = "#ee4f5b99";
// 持仓线 PnL pill 填充时的文字对比色（同 B/S 标记 labelFontColor）。
const ON_FILL = "#ffffff";

// TradingView setLineStyle：2 虚线。对齐 HL——所有叠加线一律虚线，靠标签 + 买卖色区分。
const DASHED = 2;

// 标签贴左侧（对齐 HL）：body 落在图表左部，避开右侧最新蜡烛、不再挤成右轴一竖列。
// setLineLength 是 body 距右轴的百分比（值越大 body 越靠左）；setExtendLeft 让线向左铺满到边缘。
// HL 量得：持仓线 PnL 标签最靠左（~13% 处 → 长度 85），挂单线 TP/SL 略靠右（~31% 处 → 长度 68）。
const POSITION_LINE_LENGTH = 85;
const ORDER_LINE_LENGTH = 68;
const ORDER_LINE_MOVE_TOOLTIP = "drag.to.modify";
const ORDER_LINE_CANCEL_TOOLTIP = "click.to.cancel";
const PRICE_ROLLBACK_DURATION_MS = 180;

// 数量 pill：替换 vendor 默认蓝底为 Sigla 品牌海港青（#1fd6d6 = --primary）@ 80% 透明度。
// canvas 绘制不吃 CSS var（同上），用固定 hex8（尾 cc ≈ 80% alpha）。
const QTY_BG = "#1fd6d6cc";
const QTY_BG_PENDING = "#1fd6d666";
const LIQ_BODY_BG = "#1f1f1f";
// 数量字色跟随主题前景（--foreground）的 hex 等价：深色主题白字、浅底主题近黑字。
// 对齐 theme.css：dark/:root `--foreground: oklch(1 0 0)`=白；light `oklch(0.2 0 0)`≈#1f1f1f。
const QTY_TEXT_DARK_FG = "#ffffff";
const QTY_TEXT_LIGHT_FG = "#1f1f1f";

/**
 * 数量字色跟随主题：直接读 `<html data-theme>` 判明暗，映射到前景 hex。
 * ⚠️ **不走 getComputedStyle/canvas**——本仓主题色用 oklch 定义，`getComputedStyle().color`
 * 在部分浏览器返回 `oklch(...)`，既喂不进只吃 hex 的 vendor（会 `null[1]` 崩页），canvas 归一化
 * 也未必接得住 → 一路落兜底灰。读 data-theme 属性是确定性的、零色彩空间依赖。
 * 主题切换时 widget 整棵 remount → apply 时读到的即最新主题。
 */
function resolveQtyTextColor(): string {
  if (typeof document === "undefined") return QTY_TEXT_DARK_FG;
  const theme = document.documentElement.getAttribute("data-theme") ?? "";
  // light 浅底主题 → 近黑字；dark / 缺省（=:root dark）→ 白字。
  return theme === "light" ? QTY_TEXT_LIGHT_FG : QTY_TEXT_DARK_FG;
}

/** 拍平后的统一绘制 spec。`api` 决定走哪个 vendor 工厂。 */
interface OverlaySpec extends LineSpec {
  readonly id: string;
  readonly api: "position" | "liquidation" | "order";
  readonly price: string;
  readonly qty: string;
  readonly text: string;
  /** 线 + 默认文字色。 */
  readonly lineColor: string;
  readonly bodyTextColor: string;
  /** 设置则把 body 渲染成填充 pill。 */
  readonly bodyBgColor: string | undefined;
  readonly quantityBgColor: string;
  readonly pending: boolean;
  /** 仅 order adapter 生效；position/liquidation 线保持 false。 */
  readonly editable: boolean;
  /** 仅 order adapter 生效；position/liquidation 线保持 false。 */
  readonly cancellable: boolean;
}

export interface OverlayInput {
  readonly positionLine: ChartPositionLine | null;
  readonly orderLines: readonly ChartOrderLine[];
  readonly onOrderLineMove?:
    ((payload: ChartOrderLineMovePayload) => boolean | void | Promise<boolean | void>) | undefined;
  readonly onOrderLineCancel?:
    ((payload: ChartOrderLineCancelPayload) => void | Promise<void>) | undefined;
}

/**
 * vendor 的 createPositionLine/createOrderLine 收到 null / 空串 / NaN 价格会抛
 * "Value is null" 并冒泡崩掉整个图表（无本地 ErrorBoundary → 连累整页）。
 * HL 全仓持仓 `liquidationPx` 为 null、市价单草稿线无限价等都会命中，故统一守卫：只画有效价的线。
 */
function hasValidPrice(price: string | null | undefined): price is string {
  if (price === null || price === undefined) return false;
  const s = price.trim();
  return s !== "" && Number.isFinite(Number(s));
}

/** 中立 props → 统一 specs（持仓线 + 可选强平线 + 各挂单线）。 */
function buildSpecs({ positionLine, orderLines }: OverlayInput): OverlaySpec[] {
  const specs: OverlaySpec[] = [];

  if (positionLine) {
    // 线色跟方向（多绿/空红）；PnL pill 填充色跟盈亏（盈绿/亏红），两条独立通道。
    const lineColor = positionLine.tone === "long" ? GREEN : RED;
    const pnlColor = positionLine.pnlTone === "loss" ? RED : GREEN;
    specs.push({
      id: "position",
      api: "position",
      price: positionLine.price,
      qty: positionLine.qty,
      text: positionLine.pnlText,
      lineColor,
      bodyTextColor: ON_FILL,
      bodyBgColor: pnlColor,
      quantityBgColor: QTY_BG,
      pending: false,
      editable: false,
      cancellable: false,
    });
    if (hasValidPrice(positionLine.liquidationPrice)) {
      specs.push({
        id: "liq",
        api: "liquidation",
        price: positionLine.liquidationPrice,
        qty: "",
        text: "Liq. Price",
        lineColor: RED,
        bodyTextColor: RED,
        bodyBgColor: LIQ_BODY_BG,
        quantityBgColor: QTY_BG,
        pending: false,
        editable: false,
        cancellable: false,
      });
    }
  }

  for (const line of orderLines) {
    const isPending = line.status === "pending";
    const color = line.tone === "buy" ? GREEN : RED;
    const displayColor = isPending ? (line.tone === "buy" ? GREEN_PENDING : RED_PENDING) : color;
    specs.push({
      id: line.id,
      api: "order",
      price: line.price,
      qty: line.qty,
      text: line.label,
      lineColor: displayColor,
      bodyTextColor: displayColor,
      bodyBgColor: undefined,
      quantityBgColor: isPending ? QTY_BG_PENDING : QTY_BG,
      pending: isPending,
      editable: !isPending && line.editable,
      cancellable: !isPending && line.cancellable,
    });
  }

  // 收口：任何无效价的 spec 都不喂 vendor（防 "Value is null" 崩图表连累整页）
  return specs.filter((s) => hasValidPrice(s.price));
}

type TradingLineAdapter = IPositionLineAdapter | IOrderLineAdapter;

interface OrderLineInteractionState {
  readonly editable: boolean;
  readonly cancellable: boolean;
  readonly authoritativePrice: string;
  readonly onMove:
    ((payload: ChartOrderLineMovePayload) => boolean | void | Promise<boolean | void>) | undefined;
  readonly onCancel: ((payload: ChartOrderLineCancelPayload) => void | Promise<void>) | undefined;
}

/** applier 跨调用持有的状态：已建 adapter + 上轮 specs（供 diff）。 */
export interface OverlayRegistry {
  readonly adapters: Map<string, TradingLineAdapter>;
  readonly orderInteractions: Map<string, OrderLineInteractionState>;
  readonly priceAnimations: Map<string, number>;
  prev: OverlaySpec[];
}

export function createOverlayRegistry(): OverlayRegistry {
  return {
    adapters: new Map(),
    orderInteractions: new Map(),
    priceAnimations: new Map(),
    prev: [],
  };
}

function drawTradingLine(
  adapter: TradingLineAdapter,
  spec: OverlaySpec,
  qtyTextColor: string,
  displayPrice = spec.price,
): void {
  // setPrice 需 number：display 串 → 数字仅作 vendor 绘制坐标，非金融运算（无 +-*/）。
  adapter
    .setPrice(Number(displayPrice))
    .setText(spec.text)
    .setLineColor(spec.lineColor)
    .setBodyTextColor(spec.bodyTextColor)
    .setLineStyle(DASHED)
    // 线向左铺满 + body 推到左部，避开右侧最新蜡烛（对齐 HL）。
    .setExtendLeft(true)
    .setLineLength(spec.api === "position" ? POSITION_LINE_LENGTH : ORDER_LINE_LENGTH);
  // 持仓 PnL 与强平标签填充 pill；强平边框保留红色。
  if (spec.bodyBgColor) {
    adapter
      .setBodyBackgroundColor(spec.bodyBgColor)
      .setBodyBorderColor(spec.api === "liquidation" ? spec.lineColor : spec.bodyBgColor);
  }
  if (spec.qty) {
    adapter
      .setQuantity(spec.qty)
      .setQuantityBackgroundColor(spec.quantityBgColor)
      .setQuantityBorderColor(spec.quantityBgColor)
      .setQuantityTextColor(qtyTextColor);
  }
  if (spec.api === "liquidation") {
    (adapter as IOrderLineAdapter)
      .setQuantity("")
      .setTooltip("")
      .setEditable(false)
      .setCancellable(false);
  } else if (spec.api === "order") {
    (adapter as IOrderLineAdapter).setEditable(spec.editable).setCancellable(spec.cancellable);
  }
}

function cancelPriceAnimation(registry: OverlayRegistry, id: string): void {
  const animationFrame = registry.priceAnimations.get(id);
  if (animationFrame === undefined) return;
  globalThis.cancelAnimationFrame(animationFrame);
  registry.priceAnimations.delete(id);
}

function shouldAnimateRollback(before: OverlaySpec, next: OverlaySpec): boolean {
  if (!before.pending || next.pending || before.price === next.price) return false;
  if (
    typeof globalThis.requestAnimationFrame !== "function" ||
    typeof globalThis.cancelAnimationFrame !== "function"
  ) {
    return false;
  }
  return !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function animatePriceRollback(
  adapter: TradingLineAdapter,
  registry: OverlayRegistry,
  id: string,
  from: string,
  to: string,
): void {
  const fromPrice = new BigNumber(from);
  const distance = new BigNumber(to).minus(fromPrice);
  let startedAt: number | undefined;

  const step = (now: number): void => {
    startedAt ??= now;
    const progress = Math.min((now - startedAt) / PRICE_ROLLBACK_DURATION_MS, 1);
    const easedProgress = 1 - (1 - progress) ** 3;
    const displayPrice = fromPrice.plus(distance.multipliedBy(easedProgress));
    // 动画只更新 vendor 绘制坐标；金融价格链路保持 BigNumber 到边界最后一步。
    adapter.setPrice(displayPrice.toNumber());

    if (progress < 1) {
      registry.priceAnimations.set(id, globalThis.requestAnimationFrame(step));
      return;
    }
    registry.priceAnimations.delete(id);
  };

  registry.priceAnimations.set(id, globalThis.requestAnimationFrame(step));
}

function syncOrderLineInteractions(
  adapter: IOrderLineAdapter,
  spec: OverlaySpec,
  registry: OverlayRegistry,
  input: OverlayInput,
): void {
  registry.orderInteractions.set(spec.id, {
    editable: spec.editable,
    cancellable: spec.cancellable,
    authoritativePrice: spec.price,
    onMove: input.onOrderLineMove,
    onCancel: input.onOrderLineCancel,
  });
  adapter
    .setTooltip(spec.editable ? ORDER_LINE_MOVE_TOOLTIP : "")
    .setCancelTooltip(spec.cancellable ? ORDER_LINE_CANCEL_TOOLTIP : "")
    .setEditable(spec.editable)
    .setCancellable(spec.cancellable);
}

function bindOrderLineCallbacks(
  adapter: IOrderLineAdapter,
  lineId: string,
  registry: OverlayRegistry,
): void {
  adapter
    .onMove(() => {
      const interaction = registry.orderInteractions.get(lineId);
      if (!interaction?.editable) return;
      const result = interaction.onMove?.({ lineId, rawPrice: adapter.getPrice() });
      if (result === false) {
        adapter.setPrice(Number(interaction.authoritativePrice));
        return;
      }
      if (result instanceof Promise) {
        void result.then((accepted) => {
          if (accepted === false) adapter.setPrice(Number(interaction.authoritativePrice));
        });
      }
    })
    .onCancel(() => {
      const interaction = registry.orderInteractions.get(lineId);
      if (!interaction?.cancellable) return;
      void interaction.onCancel?.({ lineId });
    });
}

/** 按当前 props 同步图上所有叠加层（增删改）。 */
export function applyOverlays(
  chart: IChartWidgetApi,
  registry: OverlayRegistry,
  input: OverlayInput,
): void {
  const next = buildSpecs(input);
  // 数量字色按当前主题解析一次（本轮所有线共用）；主题切换 remount 时自然刷新。
  const qtyTextColor = resolveQtyTextColor();
  // vendor 工厂创建失败的 spec：不注册、不记入 prev，下轮 reconcile 自然重试（见 create 分支）。
  const failedIds = new Set<string>();
  for (const op of reconcileLines(registry.prev, next)) {
    if (op.type === "remove") {
      cancelPriceAnimation(registry, op.id);
      const adapter = registry.adapters.get(op.id);
      adapter?.remove();
      registry.adapters.delete(op.id);
      registry.orderInteractions.delete(op.id);
    } else if (op.type === "create") {
      let adapter: TradingLineAdapter;
      try {
        // 账户投影不进 undo；vendor 构造抛错会留下未闭合的 undo macro，阻断后续 autosave。
        if (op.spec.api === "position") adapter = chart.createPositionLine({ disableUndo: true });
        else adapter = chart.createOrderLine({ disableUndo: true });
      } catch (e) {
        // 主序列尚无 bar 时 vendor 取 bars().last() 定锚点会抛 "Value is null"（SIGLA-82）。
        // 叠加层是装饰性投影，创建失败不许连累图表/整页：跳过本条，留给下轮重试。
        console.warn("[tradingview] create overlay line failed", op.spec.id, e);
        failedIds.add(op.spec.id);
        continue;
      }
      drawTradingLine(adapter, op.spec, qtyTextColor);
      if (op.spec.api === "order") {
        bindOrderLineCallbacks(adapter as IOrderLineAdapter, op.spec.id, registry);
      }
      registry.adapters.set(op.spec.id, adapter);
    } else {
      const adapter = registry.adapters.get(op.id);
      if (adapter) {
        cancelPriceAnimation(registry, op.id);
        const before = registry.prev.find((spec) => spec.id === op.id);
        const animateRollback = before !== undefined && shouldAnimateRollback(before, op.spec);
        drawTradingLine(
          adapter,
          op.spec,
          qtyTextColor,
          animateRollback ? before.price : op.spec.price,
        );
        if (animateRollback && before) {
          animatePriceRollback(adapter, registry, op.id, before.price, op.spec.price);
        }
      }
    }
  }
  for (const spec of next) {
    if (spec.api !== "order") continue;
    const adapter = registry.adapters.get(spec.id);
    if (adapter) syncOrderLineInteractions(adapter as IOrderLineAdapter, spec, registry, input);
  }
  // 创建失败的 spec 不推进为已应用状态：下轮 reconcile 会自然重试。
  registry.prev = next.filter((spec) => !failedIds.has(spec.id));
}

/** widget 销毁前清空（仅重置登记；视觉由 widget.remove() 一并清掉）。 */
export function resetOverlayRegistry(registry: OverlayRegistry): void {
  for (const id of registry.priceAnimations.keys()) cancelPriceAnimation(registry, id);
  registry.adapters.clear();
  registry.orderInteractions.clear();
  registry.prev = [];
}

/**
 * 就地切币时清空（widget 常驻，ADR-0085）——必须真调 vendor 的 remove()，
 * 否则上一个币的持仓线 / 挂单线 / TP-SL 会残留在新币图上。
 */
export function removeOverlays(registry: OverlayRegistry): void {
  for (const adapter of registry.adapters.values()) {
    try {
      adapter.remove();
    } catch (e) {
      console.warn("[tradingview] overlay remove() failed", e);
    }
  }
  resetOverlayRegistry(registry);
}
