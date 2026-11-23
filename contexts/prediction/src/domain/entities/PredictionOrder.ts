/**
 * PredictionOrder — **一张挂单（resting order）** 读模型（CLOB `getOpenOrders` 的一行）。
 *
 * 见 CONTEXT.md §Open Order。**identity = `id`（CLOB order id）**：撤单主键、React key。
 * 与 `PredictionPosition`（per-token 持仓）正交——一张挂单可存在而无对应持仓（挂着还没成交）。
 *
 * 边界归一化投影（ADR-0009 + `docs/architecture/entity-of-ddd.md`）：CLOB 线上金额全是字符串
 * ⇒ `safeBN` 归一，下游全程 BigNumber。**派生全在此处**（成交比例 / Total / 是否 until-cancelled），
 * 组件里不许对 DTO 裸算。
 *
 * 🔴 两条与 `PredictionPosition` 同源的语义纪律：
 * - `outcome` 是**任意字符串**（实测含 `Over`/`Under`/队名）⇒ **禁从 label 猜 Yes/No 配色**；
 * - 展示用的 `title`/`subtitle`/`icon` **不在 CLOB DTO 里**（只有 conditionId + tokenId）⇒ 由 Gamma
 *   富化 join、**可缺**（缺 → null，缩略图与标题各自兜底降级，绝不阻断整行）。
 *
 * ⚠️ **expiration 语义**：CLOB `expiration="0"` / `order_type` 非 GTD = **永不过期**（until-cancelled）。
 * Sigla 只造 GTC ⇒ 本仓挂单**恒** until-cancelled；GTD 的到期时间戳留给「别处挂的单」也能如实显示。
 */
import type BigNumber from "bignumber.js";

import { safeBN, type NumericInput } from "@sigla/shared-kernel";

import { filledFraction, orderCost } from "../calculators/order/orderMath";

/** 买卖方向。Sigla 只造 BUY，但 `getOpenOrders` 可能返回别处挂的 SELL ⇒ 两值都认。 */
export type PredictionOrderSide = "BUY" | "SELL";

/**
 * 挂单的市场展示元数据（Gamma 富化产物；CLOB 挂单 DTO 不带这些，见文件头）。
 * **全 nullable**——富化可缺（未命中 / 请求失败），缺则整体降级为占位，绝不阻断挂单列表。
 * clob mapper 与 gamma mapper 共同引用此形状，故归 domain 拥有（防 clob→gamma 层间耦合）。
 */
export interface OrderMarketMeta {
  /** 市场标题（Gamma `question` / 父事件标题兜底）。 */
  readonly title: string | null;
  /** 副标题：父事件标题 / 候选名等上下文。 */
  readonly subtitle: string | null;
  /** 缩略图 URL（空串已归一为 null）。 */
  readonly icon: string | null;
}

export interface PredictionOrderFields {
  /** identity：CLOB order id（撤单主键）。 */
  readonly id: string;
  /** 下单的 clobTokenId（= `asset_id`；Gamma 富化 join 键之一）。 */
  readonly asset: string;
  /** 市场 conditionId（= DTO `market`；Gamma 富化 join 键之一）。 */
  readonly conditionId: string;
  readonly side: PredictionOrderSide;
  /** ⚠️ **任意字符串**（含队名 / Over-Under）⇒ **禁从 label 猜 Yes/No 配色**。 */
  readonly outcome: string;
  /** 挂单限价（$/share ∈ 0..1）。 */
  readonly price: NumericInput;
  /** 原始下单量（份额）。 */
  readonly originalSize: NumericInput;
  /** 已成交量（份额；`0` = 全未成交）。 */
  readonly sizeMatched: NumericInput;
  /** 到期时刻（unix ms）；`null` = **永不过期**（until-cancelled / GTC）。 */
  readonly expirationMs: number | null;
  /** CLOB 撮合状态（`live` / `matched` …；原样透出，壳不据此渲主态）。 */
  readonly status: string;
  /** 市场标题（Gamma 富化；缺 → null）。 */
  readonly title: string | null;
  /** 副标题：父事件标题等上下文（Gamma 富化；缺 → null）。 */
  readonly subtitle: string | null;
  /** 缩略图（Gamma 富化；空串已归一为 null，缩略图自兜底）。 */
  readonly icon: string | null;
}

export class PredictionOrder implements PredictionOrderFields {
  readonly id: string;
  readonly asset: string;
  readonly conditionId: string;
  readonly side: PredictionOrderSide;
  readonly outcome: string;
  readonly price: BigNumber;
  readonly originalSize: BigNumber;
  readonly sizeMatched: BigNumber;
  readonly expirationMs: number | null;
  readonly status: string;
  readonly title: string | null;
  readonly subtitle: string | null;
  readonly icon: string | null;

  constructor(fields: PredictionOrderFields) {
    this.id = fields.id;
    this.asset = fields.asset;
    this.conditionId = fields.conditionId;
    this.side = fields.side;
    this.outcome = fields.outcome;
    this.price = safeBN(fields.price);
    this.originalSize = safeBN(fields.originalSize);
    this.sizeMatched = safeBN(fields.sizeMatched);
    this.expirationMs = fields.expirationMs;
    this.status = fields.status;
    this.title = fields.title;
    this.subtitle = fields.subtitle;
    this.icon = fields.icon;
  }

  /** 挂单名义总额（Total 列）= 限价 × 原始量（全部成交时的花费/回收）。 */
  get total(): BigNumber {
    return orderCost(this.originalSize, this.price);
  }

  /** 成交比例（0..1）——进度条与 Filled 列的**唯一判据**，组件不许自算。 */
  get filledFraction(): BigNumber {
    return filledFraction(this.sizeMatched, this.originalSize);
  }

  /** 是否已部分成交（`sizeMatched > 0`）——进度条着色 / Filled 列高亮判据。 */
  get isPartiallyFilled(): boolean {
    return this.sizeMatched.isGreaterThan(0);
  }

  /** 是否永不过期（until-cancelled / GTC）；`false` = 有到期时刻（见 `expirationMs`）。 */
  get isUntilCancelled(): boolean {
    return this.expirationMs === null;
  }
}
