/**
 * PredictionMarket — 最小可交易单元，**恒为一个二元盘、恰持两个 `OutcomeToken`**，对应 Gamma
 * market（`conditionId`）。见 CONTEXT.md §PredictionMarket / §isYesNo。
 *
 * ⚠️ domain 层**无特权「Yes 侧」**：`yesToken`/`noToken` **按 canonical side 定位、绝不靠 index**——
 * 非-Yes/No market 两侧顺序不稳定（实测同一对队伍两种顺序都出现），靠 index 会静默买反侧（同 OutcomeSide 坑）。
 * ⚠️ **也不靠 `label` 字面量**（SIGLA-564）：上游会把 `outcomes` 一起本地化，字面量判别式在 13/15 个
 * Gamma locale 下当场失效。侧别的裁定收在 ACL（`mapGammaEvent` 按英文基线定），这里只读 `token.side`。
 * ⚠️ 与 perps `PerpMarket`（= 整个可交易场馆）语义不同，各 context 术语自洽（CONTEXT.md 即消歧源）。
 */
import type BigNumber from "bignumber.js";

import { safeBN, safeBNNullable, type NumericInput } from "@sigla/shared-kernel";

import type { CanonicalSide, OutcomeToken } from "./OutcomeToken";

/**
 * Gamma `sportsMarketType` 的决胜盘值（Match Winner）——game 卡只投影它（ADR-0078 D4）。
 *
 * `export` 是给 `gameOdds` 的六值白名单拼 MONEYLINE 那一档用的（**三档共用一份清单**，票 05）：
 * 白名单要当线格式裁剪的判据，多一份副本就多一处「客户端要读、线上没裁到」的静默漏发。
 */
export const GAME_MONEYLINE_MARKET_TYPE = "moneyline";

/**
 * 主线选取的三级排序键（PRD C1：`competitive` → `volumeNum` → `liquidityNum` 全降序）。
 *
 * 🔴 **整组挂成一个可空字段、不是三个平铺的数字**：这三项**只对赛盘有意义**——上游只给赛盘、浏览
 * 线格式也只下发给赛盘（`shapeMarketDto` 的条件下发）。摊平成 `market.volume` 这种通名字段，非赛盘
 * 上就会读到一个「看着像真值的 0」；整组为 `null` 则读的人一眼知道这条盘压根没有这套键。
 *
 * 组内**单项缺失仍归一成 0**（= 排最后）：那正是「该键缺失即退下一键」要的语义。
 */
export interface MainLineRank {
  readonly competitive: BigNumber;
  readonly volume: BigNumber;
  readonly liquidity: BigNumber;
}

/** `MainLineRank` 的构造入参（各项可缺，缺项归 0）。 */
export interface MainLineRankInput {
  readonly competitive?: NumericInput;
  readonly volume?: NumericInput;
  readonly liquidity?: NumericInput;
}

export interface PredictionMarketFields {
  /** Gamma market `id`。 */
  readonly id: string;
  /** CTF condition 唯一 id（`0x…`）。 */
  readonly conditionId: string;
  /** 该腿在多结果 event 里的候选名（如 `"Spain"`）；二元 event 里可为 `null`。 */
  readonly groupItemTitle: string | null;
  /**
   * 体育/电竞赛盘市场语义（Gamma `sportsMarketType`，如 `"moneyline"`）；普通预测盘缺省 null。
   * game 卡靠 `isMoneyline` 在多-market 赛事里定位决胜盘（ADR-0078 D4）。
   */
  readonly sportsMarketType?: string | null;
  /**
   * 让分 / 大小分的线值（`spreads` 恒负、`totals` 为总分线）；moneyline 与普通盘缺省 null。
   *
   * 🔴 **`null` 不是 `0`**：`0` 是合法线值（足球 `O/U 0.5` 之类的档位是真的存在的），
   * 「这条盘没有线」必须与「线是 0」分得开 ⇒ 走 `safeBNNullable` 不走 `safeBN`。
   */
  readonly line?: NumericInput;
  /** 主线选取的三级排序键；**非赛盘不传**（见 `MainLineRank`）。 */
  readonly mainLineRank?: MainLineRankInput | null;
  /** 两侧 outcome token（合法二元盘恰 2 个，索引对齐 Gamma outcomes/clobTokenIds/outcomePrices）。 */
  readonly tokens: readonly OutcomeToken[];
  /**
   * 该腿是否已结算（Gamma market 级 `closed`）。
   *
   * ⚠️ **判据是 `closed` 不是 `active`**——实测已淘汰候选（World Cup 的 England/France/Brazil）
   * 仍是 `active: true`，但 `closed: true` + `umaResolutionStatus: "resolved"`、Yes 价钉死 0。
   * `active && !closed` 筛 World Cup 恰得 Spain + Argentina，与官方前端一致。
   */
  readonly isResolved: boolean;
}

export class PredictionMarket implements PredictionMarketFields {
  readonly id: string;
  readonly conditionId: string;
  readonly groupItemTitle: string | null;
  readonly sportsMarketType: string | null;
  readonly line: BigNumber | null;
  readonly mainLineRank: MainLineRank | null;
  readonly tokens: readonly OutcomeToken[];
  readonly isResolved: boolean;

  constructor(fields: PredictionMarketFields) {
    this.id = fields.id;
    this.conditionId = fields.conditionId;
    this.groupItemTitle = fields.groupItemTitle;
    this.sportsMarketType = fields.sportsMarketType ?? null;
    this.line = safeBNNullable(fields.line ?? null);
    const rank = fields.mainLineRank ?? null;
    this.mainLineRank =
      rank === null
        ? null
        : {
            competitive: safeBN(rank.competitive ?? 0),
            volume: safeBN(rank.volume ?? 0),
            liquidity: safeBN(rank.liquidity ?? 0),
          };
    this.tokens = fields.tokens;
    this.isResolved = fields.isResolved;
  }

  /** 恰持两个 outcome token（合法二元盘的结构前提）。 */
  get isBinary(): boolean {
    return this.tokens.length === 2;
  }

  /**
   * 决胜盘（Match Winner）——`sportsMarketType === "moneyline"` 且恰两队。game 卡只投影它
   * （ADR-0078 D4）：多-market 赛事里 `child_moneyline`（分局）/`totals`/`map_handicap` 等一律不取。
   */
  get isMoneyline(): boolean {
    return this.sportsMarketType === GAME_MONEYLINE_MARKET_TYPE && this.tokens.length === 2;
  }

  /**
   * 两侧 canonical side 恰为 `{yes,no}` 时才有 Yes/No 语义（CONTEXT.md §isYesNo）。
   *
   * 🔴 **判的是 side 不是 label**：`label` 是上游发来的展示文案，`locale=zh` 下它是 `["是","否"]`。
   */
  get isYesNo(): boolean {
    return this.hasSidePair("yes", "no");
  }

  /** Yes 侧 token（按 canonical side 定位）；非-Yes/No → null。 */
  get yesToken(): OutcomeToken | null {
    return this.isYesNo ? this.tokenOfSide("yes") : null;
  }

  /** No 侧 token（按 canonical side 定位）；非-Yes/No → null。 */
  get noToken(): OutcomeToken | null {
    return this.isYesNo ? this.tokenOfSide("no") : null;
  }

  /** 结算为 Yes 的隐含概率 = `yesToken.price`；非-Yes/No market 无单一 chance → null。 */
  get chance(): BigNumber | null {
    return this.yesToken?.price ?? null;
  }

  /**
   * 两侧 canonical side 恰为 `{up,down}` 时才有涨跌语义（crypto up-or-down 盘，票 07）。
   * 与 Yes/No 正交——updown 盘 `isYesNo=false`，故 Phase-1 会落 `unsupported`，需本组访问器专门渲染。
   */
  get isUpDown(): boolean {
    return this.hasSidePair("up", "down");
  }

  /** Up 侧 token（按 canonical side 定位，绝不靠 index）；非-Up/Down → null。 */
  get upToken(): OutcomeToken | null {
    return this.isUpDown ? this.tokenOfSide("up") : null;
  }

  /** Down 侧 token（按 canonical side 定位）；非-Up/Down → null。 */
  get downToken(): OutcomeToken | null {
    return this.isUpDown ? this.tokenOfSide("down") : null;
  }

  /**
   * 两侧 canonical side 恰为 `{over,under}` 时才有大小分语义（`totals` / `tennis_match_totals` 档，票 03）。
   * 与 Yes/No、Up/Down 正交——这类盘同样落 `unsupported`，只由 game 卡的 TOTAL 列消费。
   */
  get isOverUnder(): boolean {
    return this.hasSidePair("over", "under");
  }

  /** Over 侧 token（**按 canonical side 定位、绝不靠 index**，同 yes/up 两组的理由）；非-Over/Under → null。 */
  get overToken(): OutcomeToken | null {
    return this.isOverUnder ? this.tokenOfSide("over") : null;
  }

  /** Under 侧 token（按 canonical side 定位）；非-Over/Under → null。 */
  get underToken(): OutcomeToken | null {
    return this.isOverUnder ? this.tokenOfSide("under") : null;
  }

  /** 恰两侧、且两侧 side 恰为给定的这一对（顺序不论——顺序本就不稳，见类注释）。 */
  private hasSidePair(a: CanonicalSide, b: CanonicalSide): boolean {
    if (this.tokens.length !== 2) return false;
    const sides = new Set(this.tokens.map((t) => t.side));
    return sides.size === 2 && sides.has(a) && sides.has(b);
  }

  /** 该 side 的 token；调用前先过 `hasSidePair`（本方法不自证市场语义）。 */
  private tokenOfSide(side: CanonicalSide): OutcomeToken | null {
    return this.tokens.find((t) => t.side === side) ?? null;
  }
}
