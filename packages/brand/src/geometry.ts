/**
 * Twin Candles（双烛）的几何单一源头。
 *
 * 画布是 100×100 的设计坐标。两根 K 线蜡烛叠放：大的是用户（半闭眼在休息），
 * 小的是用户的 agent（睁眼看向右边的行情）。所有尺寸由笔画单位 U 与实体尺寸推出，
 * 各端的 SVG、React 组件、光栅图都从这里取数，不另写坐标。
 */

/** 笔画单位：影线宽。 */
export const STROKE_UNIT = 5;
/** 影线长 = 实体高 × 本比例（上下等长；小的下影线按基线反推）。 */
export const WICK_RATIO = 0.2;
/** 实体圆角 = 实体宽 × 本比例。 */
export const RADIUS_RATIO = 0.36;

export interface CandleBody {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface Candle extends CandleBody {
  /** 圆角 */
  readonly r: number;
  /** 上影线露出实体的长度 */
  readonly top: number;
  /** 下影线露出实体的长度 */
  readonly bot: number;
  /** 影线宽 */
  readonly ww: number;
}

const BIG_BODY: CandleBody = { x: 16, y: 26, w: 44, h: 52 };
const SMALL_BODY: CandleBody = { x: 50, y: 50, w: 30, h: 34 };

function candle(body: CandleBody, ww: number, bot?: number): Candle {
  const top = Math.round(body.h * WICK_RATIO);
  return { ...body, ww, r: Math.round(body.w * RADIUS_RATIO), top, bot: bot ?? top };
}

/** 大的（用户）。 */
export const BIG: Candle = candle(BIG_BODY, STROKE_UNIT);
/** 小的（agent）：下影线末端与大的落在同一条基线。 */
export const SMALL: Candle = candle(
  SMALL_BODY,
  STROKE_UNIT,
  BIG_BODY.y + BIG_BODY.h + BIG.top - (SMALL_BODY.y + SMALL_BODY.h),
);

/** 下影线末端所在的基线 y。 */
export const BASELINE_Y = BIG.y + BIG.h + BIG.bot;

/**
 * 尺寸档：每档都从主稿派生，只做减法。
 * - L（≥48px）完整主稿：细缝、眼睛高光
 * - M（24–32px）去高光、缝加宽、眼睛放大
 * - S（16px）影线与缝加粗、眼睛重画成粗短横 / 竖条
 */
export type Tier = "L" | "M" | "S";

export interface TierSpec {
  /** 小的与大的之间的分隔缝 */
  readonly gap: number;
  /** 眼睛缩放 */
  readonly eye: number;
  readonly glint: boolean;
  /** 影线宽 */
  readonly ww: number;
  /** 在 100 画布里的整体缩放（光学居中之前） */
  readonly scale: number;
  /** 16px 专用眼睛 */
  readonly small: boolean;
}

export const TIERS: Record<Tier, TierSpec> = {
  L: { gap: STROKE_UNIT / 2, eye: 1, glint: true, ww: STROKE_UNIT, scale: 0.92, small: false },
  M: {
    gap: STROKE_UNIT * 0.8,
    eye: 1.12,
    glint: false,
    ww: STROKE_UNIT,
    scale: 0.94,
    small: false,
  },
  S: {
    gap: STROKE_UNIT * 1.6,
    eye: 1,
    glint: false,
    ww: STROKE_UNIT * 1.6,
    scale: 1.1,
    small: true,
  },
};

/** 影线缩短后整组变矮，统一放大回原视觉高度（左右仍留安全边距）。 */
const GROW = 1.12;
/** 组合包围盒中心。 */
const CENTER = { x: 48, y: 52 } as const;
/** 光学居中：大的在左上、重心偏左 → 画布中心往右 1.5、往上 1。 */
const OPTICAL = { x: 51.5, y: 49 } as const;

/** 放进 100×100 图标格时的变换。 */
export function tileTransform(tier: Tier): string {
  const s = (TIERS[tier].scale * GROW).toFixed(3);
  return `translate(${OPTICAL.x} ${OPTICAL.y}) scale(${s}) translate(${-CENTER.x} ${-CENTER.y})`;
}

/**
 * 不带图标格、单独使用时的视口（正方形，含光学偏移）：
 * 组合包围盒 x 16–80、y 16–88，正方形边长 74。
 */
export const MARK_BOX = { x: 9.5, y: 16, size: 74 } as const;
export const MARK_VIEWBOX = `${MARK_BOX.x} ${MARK_BOX.y} ${MARK_BOX.size} ${MARK_BOX.size}`;
