/**
 * OutcomeToken — 一个 `PredictionMarket` 的一侧（Polygon CTF 上的 ERC1155 outcome token）。
 *
 * 见 CONTEXT.md §OutcomeToken。identity = `clobTokenId`（77 位大整数**字符串**，永不转 number、
 * 永不进 URL）。`label` 是**任意字符串**——经典预测是 `"Yes"`/`"No"`，体育/电竞可为队名 /
 * `"Over"`/`"Under"`/`"Odd"`/`"Even"`。`price` ∈ 0..1（BigNumber，= 市场隐含概率）。
 *
 * 🔴 **`label` 是展示，`side` 才是判别式**（SIGLA-564）：上游会把 `outcomes` 连同正文一起本地化
 * （实测 15 个 Gamma locale 里 13 个翻 `Yes`/`No`，`Up`/`Down` 连同一门语言内都有多种译法）⇒
 * 拿 label 字面量当判别式会在这些语言下静默丢掉 Yes/No 语义。见 CONTEXT.md §isYesNo。
 */
import type BigNumber from "bignumber.js";

import { safeBN, type NumericInput } from "@sigla/shared-kernel";

/**
 * **不随 locale 漂的**侧别（canonical side）——三组正交的二元语义各占两个值。
 *
 * 🔴 字面量联合而非布尔堆叠：`isYes`/`isNo`/`isUp`… 六个布尔能表达出「既是 Yes 又是 Down」这种
 * 不存在的态，而侧别本就是**互斥单选**。非这三组的侧（队名 / `Odd`/`Even` / 多结果候选名）是 `null`。
 */
export type CanonicalSide = "yes" | "no" | "up" | "down" | "over" | "under";

/** 英文基线 label → canonical side 的**全部**对应（大小写逐字，同上游原文）。 */
const SIDE_BY_ENGLISH_LABEL: Readonly<Record<string, CanonicalSide>> = {
  Yes: "yes",
  No: "no",
  Up: "up",
  Down: "down",
  Over: "over",
  Under: "under",
};

/**
 * **英文基线** label → canonical side；不属于三组之一（队名 / `Odd`/`Even` / 候选名）→ `null`。
 *
 * ⚠️ 收的必须是**英文基线**的 label：被本地化过的 label 一律认不出来（那正是 SIGLA-564 的病灶）。
 * 唯一该喂它本地化 label 的场景是「没有英文基线可用」的兜底——见 `OutcomeTokenFields.side`。
 */
export function canonicalSideOfEnglishLabel(label: string): CanonicalSide | null {
  return SIDE_BY_ENGLISH_LABEL[label] ?? null;
}

export interface OutcomeTokenFields {
  /** ERC1155 token id（77 位大整数字符串，CLOB 交易主键 / WS 订阅 key）。 */
  readonly clobTokenId: string;
  /** 该侧展示标签（任意字符串，**原样不译**——上游给什么就是什么，绝不归一化回英文）。 */
  readonly label: string;
  /** 隐含概率 ∈ 0..1（Gamma `outcomePrices` 的对应项）。 */
  readonly price: NumericInput;
  /**
   * canonical side（不随 locale 漂）。**裁定归 ACL**（`mapGammaEvent` 按英文基线定），本字段只是
   * 把结论带进领域态。
   *
   * **缺省（键位省略）= 拿 `label` 当英文基线回落**：英文基线本身、以及测试夹具里直接写
   * `label: "Yes"` 的构造都落这条路，结论与显式喂进来的一致。
   *
   * 🔴 **显式 `null` 与省略不是一回事**：`null` = 裁定过了、这一侧就是没有 canonical side，构造函数
   * **不许**再回头去猜本地化 label（ACL 在「基线里认不出这一侧」时喂的正是 `null`）。
   */
  readonly side?: CanonicalSide | null;
}

export class OutcomeToken implements OutcomeTokenFields {
  readonly clobTokenId: string;
  readonly label: string;
  readonly price: BigNumber;
  readonly side: CanonicalSide | null;

  constructor(fields: OutcomeTokenFields) {
    this.clobTokenId = fields.clobTokenId;
    this.label = fields.label;
    this.price = safeBN(fields.price);
    // `!== undefined` 而非 `??`：显式 `null`（ACL 裁定「无侧别」）必须原样留住，见 `OutcomeTokenFields.side`。
    this.side = fields.side !== undefined ? fields.side : canonicalSideOfEnglishLabel(fields.label);
  }
}
