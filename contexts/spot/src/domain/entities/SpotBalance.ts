import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel/server";

export interface SpotBalanceFields {
  /** HL L1 token 名（协议身份，`spotSend` / 关联用）；展示走 `displayName`。 */
  readonly coin: string;
  readonly token: number;
  /**
   * Spot Token Display Name（shared-kernel 按网络映射，testnet `TZERO` → `USDT`，ADR-0167）；
   * 缺省 = L1 名 `coin`。只进渲染，不得当 key / 协议参数。
   */
  readonly displayName?: string;
  readonly total: string;
  readonly hold: string;
  /**
   * unified account（portfolio margin）下的 spot 侧冻结量；分离账户不下发。
   * 在场时它、而非 `hold`，才是 spot 可动用额的扣减项（HL 官方口径）。
   */
  readonly spotHold?: string;
  /** 入场名义本金（USDC）；USDC 自身为 "0"。 */
  readonly entryNtl: string;
  /** Portfolio Margin 下该 token 自动供给量；只在供给行下发。 */
  readonly supplied?: string;
  /** Portfolio Margin 下该 token 借款量（含息）；只在有债行下发，此时 `total` 为负。 */
  readonly borrowed?: string;
  /** Portfolio Margin 下「维持保证金后可用量」（wire 顶层 `tokenToAvailableAfterMaintenance`）；非 PM 不下发，值可为负。 */
  readonly availableAfterMaintenance?: string;
}

/**
 * PNL 留空的账户侧输入（官方前端 bundle 行渲染 `I`，2026-10-09 抓取）：
 * 满足 (b) `unifiedBalance` 且 token ∈ `dexCollateralTokens`，或 (c) `portfolioMargin` 且 token ∈ `borrowLendTokens`
 * 时 PNL / ROE 留空；(a) `entryNtl == 0` 由余额自身判断。
 * 集合未知（meta 未到）按空集处理，即不额外留空——不凭空吞掉有成本基准的 PNL。
 */
export interface SpotPnlBlankContext {
  /** 账户模式是 unifiedAccount 或 portfolioMargin。 */
  readonly unifiedBalance: boolean;
  readonly portfolioMargin: boolean;
  /** 全体 perp dex 的 `collateralToken`（spot token index）。 */
  readonly dexCollateralTokens: ReadonlySet<number>;
  /** borrow/lend reserve 的 token index。 */
  readonly borrowLendTokens: ReadonlySet<number>;
}

/** 无账户上下文（第三方视角 / 分离账户 / 上下文未到）：只剩 `entryNtl == 0` 留空。 */
export const NO_PNL_BLANKING: SpotPnlBlankContext = {
  unifiedBalance: false,
  portfolioMargin: false,
  dexCollateralTokens: new Set(),
  borrowLendTokens: new Set(),
};

export class SpotBalance {
  readonly coin: string;
  readonly token: number;
  /** 展示名（未命中映射表即 L1 名）；只进渲染。 */
  readonly displayName: string;
  readonly total: BigNumber;
  readonly hold: BigNumber;
  /** wire 未下发时为 null（分离账户）。 */
  readonly spotHold: BigNumber | null;
  readonly entryNtl: BigNumber;
  /** wire 未下发时为 null（非 Portfolio Margin 或该 token 无供给）。 */
  readonly supplied: BigNumber | null;
  /** wire 未下发时为 null（非 Portfolio Margin 或该 token 无借款）。 */
  readonly borrowed: BigNumber | null;
  /** wire 未下发时为 undefined；Portfolio Margin 清算价的输入（官方 bundle `Te`）。 */
  readonly availableAfterMaintenance: BigNumber | undefined;

  constructor(fields: SpotBalanceFields) {
    this.coin = fields.coin;
    this.token = fields.token;
    this.displayName = fields.displayName ?? fields.coin;
    this.total = safeBN(fields.total);
    this.hold = safeBN(fields.hold);
    this.spotHold = fields.spotHold === undefined ? null : safeBN(fields.spotHold);
    this.entryNtl = safeBN(fields.entryNtl);
    this.supplied = fields.supplied === undefined ? null : safeBN(fields.supplied);
    this.borrowed = fields.borrowed === undefined ? null : safeBN(fields.borrowed);
    this.availableAfterMaintenance =
      fields.availableAfterMaintenance === undefined
        ? undefined
        : safeBN(fields.availableAfterMaintenance);
  }

  /**
   * 可用余额 = total − hold。**下单 / 划转 / 报价可用额一律取这个**。
   *
   * ⚠️ 官方前端并存两个公式，别混：本 getter 对应官方 `B5`（14 处调用：下单可用额、
   * outcome 报价、加保证金…）；`spotAvailable` 对应官方 `z5`（6 处：质押划转、
   * spot available 提示、Core↔EVM 的 HYPE）。分离账户下两者相等，unified 下才分叉。
   */
  get available(): BigNumber {
    return this.total.minus(this.hold);
  }

  /**
   * spot 侧可动用额 = total − (spotHold ?? hold)（官方 `z5`）。
   *
   * unified account 下 `hold` 含 perps 侧占用，扣它会**低估** spot 侧真正能动的量；
   * 该场景下官方改扣只含 spot 侧冻结的 `spotHold`。分离账户 wire 不下发 `spotHold`，
   * 回落 `hold` 后与 `available` 完全一致。见 contexts/staking/CONTEXT.md「三个 HYPE 余额桶」。
   */
  get spotAvailable(): BigNumber {
    return this.total.minus(this.spotHold ?? this.hold);
  }

  /** USDC 本身无有意义的 PNL（entryNtl 恒为 0）。 */
  get hasMeaningfulPnl(): boolean {
    return this.coin !== "USDC";
  }

  /** 官方 PNL 留空规则：(a) entryNtl == 0；(b) unified/PM + dex 保证金 token；(c) PM + borrow/lend token。 */
  private isPnlBlank(blank: SpotPnlBlankContext): boolean {
    if (!this.hasMeaningfulPnl || !this.entryNtl.isGreaterThan(0)) return true;
    if (blank.unifiedBalance && blank.dexCollateralTokens.has(this.token)) return true;
    return blank.portfolioMargin && blank.borrowLendTokens.has(this.token);
  }

  /**
   * PNL（USDC）= 当前 USDC Value − entryNtl；命中留空规则返回 null。
   * `usdcValue` 为 null（缺价）时由调用方整格 `--`，不进本方法（不拿 0 冒充缺值）。
   */
  pnl(usdcValue: BigNumber, blank: SpotPnlBlankContext = NO_PNL_BLANKING): BigNumber | null {
    if (this.isPnlBlank(blank)) return null;
    return usdcValue.minus(this.entryNtl);
  }

  /** ROE% = PNL / entryNtl × 100；留空规则同 {@link pnl}。 */
  roe(usdcValue: BigNumber, blank: SpotPnlBlankContext = NO_PNL_BLANKING): BigNumber | null {
    const p = this.pnl(usdcValue, blank);
    if (p === null) return null;
    return p.dividedBy(this.entryNtl).multipliedBy(100);
  }
}
