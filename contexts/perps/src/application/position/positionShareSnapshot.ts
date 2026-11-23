/**
 * positionShareSnapshot —— 分享卡的**卡面快照**选择器（纯展示坍缩，ADR-0099）。
 *
 * 与同目录 `pnlCellDisplay` / `fundingCellDisplay` 同形态：只做「格式化 + 判别式」，
 * 不新建 entity、不新建 calculator——ROE 一律取 `PositionMarginView.returnOnEquity`，
 * 价格走 `PerpMarket.formatOfficialPriceFormattedForDisplay`（逐值补零）。
 *
 * **冻结**是这份快照的定义性质（CONTEXT「卡面快照」）：调用方在**点击分享入口那一刻**
 * 读一次 mark 快照后构造它，之后卡面不再跟随实时推送——用户存下来的图必须等于他看过的图。
 * 冻结靠调用方的构造时机保证（弹窗零订阅），本函数只是纯坍缩。
 *
 * 字段面刻意窄（ADR-0099 决策 4，隐私非排版）：**不含 size / $PnL / 名义价值 / 保证金 /
 * 账户权益**——ROE% 无量纲，晒得出战绩晒不出身家。别顺手往这里加字段。
 */
import BigNumber from "bignumber.js";

import { formatSignedPercent, withThousands } from "@sigla/shared-kernel";

import type { PerpMarket } from "../../domain/entities/PerpMarket";
import type { Position } from "../../domain/entities/Position";
import type { PositionMarginView } from "../margin/MarginService";

/** 数值缺失占位（mark 未到时的降级）。 */
const DASH = "—";

/** 卡面涨跌口径：盈利 / 亏损 / 未知（mark 未到，不臆造方向）。 */
export type PositionShareTone = "profit" | "loss" | "unknown";

export interface PositionShareSnapshotInput {
  readonly position: Position;
  readonly market: PerpMarket;
  /**
   * 点击那一刻的 mark 快照（`readMarkSnapshot` 缺数据时回退 ""）。
   * 与 `view` 同源同一刻——两者要么都有、要么都无。
   */
  readonly markPrice: string | undefined;
  /** 该刻 mark 下的保证金视图（mark 缺失时 undefined，卡面 ROE 降级为 —）。 */
  readonly view: PositionMarginView | undefined;
}

/** 卡面快照：已格式化的展示串 + 方向/涨跌判别式。渲染层只摆版，不再算。 */
export interface PositionShareSnapshot {
  readonly coin: string;
  /** 商业展示名 `{COIN}-USDC`。 */
  readonly displayName: string;
  readonly isLong: boolean;
  readonly leverage: number;
  /** 方向 × 杠杆徽章：`LONG 20X` / `SHORT 20X`（卡面恒定英文，ADR-0099 决策 2）。 */
  readonly directionText: string;
  /** `+5.1%` / `-2.3%`（1dp，零无 `+`，对齐官方 ShareModal）；mark 未到时 `—`。 */
  readonly roeText: string;
  readonly tone: PositionShareTone;
  readonly entryPriceText: string;
  readonly markPriceText: string;
  /** 原始十进制串（私信卡片载荷用；展示串带千分位，不能反解回数值）。 */
  readonly roePct?: string | null;
  readonly entryPrice?: string | null;
  readonly markPrice?: string | null;
}

/**
 * `formatOfficialPriceFormattedForDisplay` 按展示精度舍入（非零价格舍入后变 0 时抛 RangeError）。
 * 卡面是展示层：无法格式化就降级成 `—`，绝不让一张分享卡把交易页带崩。
 */
function tryFormatPrice(market: PerpMarket, price: string | undefined): string {
  if (price === undefined || price === "") return DASH;
  try {
    return market.formatOfficialPriceFormattedForDisplay(price, price);
  } catch {
    return DASH;
  }
}

/** 原始价：非法 / 缺失 → null（卡片载荷不收显示串）。 */
function rawPrice(value: string | undefined): string | null {
  if (value === undefined || value === "") return null;
  const parsed = new BigNumber(value);
  return parsed.isFinite() ? parsed.toFixed() : null;
}

/** 官方 ShareModal：`e>0 ? "+" : ""` + 1dp，零不带 `+`（SIGLA-1227）。 */
function formatRoe(roe: BigNumber): string {
  const pct = roe.times(100);
  const text = withThousands(formatSignedPercent(pct, 1));
  return `${pct.isZero() ? text.replace(/^\+/, "") : text}%`;
}

export function buildPositionShareSnapshot(
  input: PositionShareSnapshotInput,
): PositionShareSnapshot {
  const { position, market, markPrice, view } = input;
  const roe = view?.returnOnEquity;
  const tone: PositionShareTone =
    roe === undefined ? "unknown" : roe.isNegative() ? "loss" : "profit";

  return {
    coin: position.coin,
    displayName: market.displayName,
    isLong: position.isLong,
    leverage: position.leverage,
    directionText: `${position.isLong ? "LONG" : "SHORT"} ${position.leverage}X`,
    roeText: roe === undefined ? DASH : formatRoe(roe),
    tone,
    entryPriceText: tryFormatPrice(market, position.entryPrice.toFixed()),
    markPriceText: tryFormatPrice(market, markPrice),
    roePct: roe === undefined ? null : roe.times(100).toFixed(),
    entryPrice: position.entryPrice.toFixed(),
    markPrice: rawPrice(markPrice),
  };
}
