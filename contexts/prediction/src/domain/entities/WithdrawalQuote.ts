/**
 * WithdrawalQuote — `POST bridge.polymarket.com/quote` 的读模型（边界归一化投影，ADR-0009）。
 *
 * 🔴 **它是纯展示，不参与执行**：`POST /withdraw` **不吃 `quoteId`** ⇒ 报价既不是承诺、也无处设滑点
 * （换币发生在钱到桥之后）。⇒ **拿报价失败当提交闸 = 拿供应商故障惩罚用户**（ADR-0082 决策 8）。
 *
 * 🔴 **`estReceive` 按\*\*目标币\*\*的 decimals 归一化，不是 pUSD 的 6 位**：提 ETH 时线上给的是 wei
 * （18 位），照 6 位算会把 0.003 ETH 显示成 3000000000000 —— 一个大到荒谬却完全不报错的数字。
 *
 * 全部数值 BigNumber（金融算术硬规则）。React-free（domain 层铁律）。
 */
import type BigNumber from "bignumber.js";

import { safeBN, type NumericInput } from "@sigla/shared-kernel";

/** 费用明细（USD）——**照 quote 给的真实数字**，一个都不许编（ADR-0082 决策 9）。 */
export interface WithdrawalFees {
  /** 目标链的 gas。 */
  readonly gasUsd: BigNumber;
  /** bridge 的服务费。 */
  readonly serviceUsd: BigNumber;
  /** 兑换损耗（Uniswap 池的价格冲击）。 */
  readonly swapImpactUsd: BigNumber;
  /** 三项之外还有 fill cost 等，故**总额取上游给的 `totalImpactUsd`**，不自行相加（口径由上游定）。 */
  readonly totalUsd: BigNumber;
}

export interface WithdrawalQuoteFields {
  /** 目标币到账额，**线上是目标币的最小单位字符串**。 */
  readonly estToTokenBaseUnit: NumericInput;
  /** 目标币精度（来自 `/supported-assets` 的那一行，**不是** pUSD 的 6）。 */
  readonly toTokenDecimals: number;
  readonly estInputUsd: NumericInput;
  readonly estOutputUsd: NumericInput;
  readonly estCheckoutTimeMs: number;
  readonly fees: WithdrawalFees;
}

/**
 * 「费用吃掉本金过半」的告警线。
 *
 * ⚠️ **这条阈值是我们的判断，不是官方数字**——但它作用在**真实报价**上（不像稿子那个编出来的
 * 1:1 换算）。选一半而不是某个精细比例：它要回答的是「这笔提现还值不值得做」，那是个粗判断。
 */
const FEE_ALARM_RATIO = 0.5;

export class WithdrawalQuote {
  /** 预计到账的**目标币**数量（human 单位）。 */
  readonly estReceive: BigNumber;
  readonly estInputUsd: BigNumber;
  readonly estOutputUsd: BigNumber;
  readonly estCheckoutTimeMs: number;
  readonly fees: WithdrawalFees;

  constructor(fields: WithdrawalQuoteFields) {
    this.estReceive = safeBN(fields.estToTokenBaseUnit).shiftedBy(-fields.toTokenDecimals);
    this.estInputUsd = safeBN(fields.estInputUsd);
    this.estOutputUsd = safeBN(fields.estOutputUsd);
    this.estCheckoutTimeMs = fields.estCheckoutTimeMs;
    this.fees = fields.fees;
  }

  /**
   * 🔴 **几乎收不到钱**——费用吃光本金。用户要在签名前知道这件事，否则他会把 $1 提到以太坊主网
   * 然后收到 $0。判据用**真实报价**算，**不编一个最小提现额下限**（那个字段的语义是充值下限）。
   */
  get feesEatPrincipal(): boolean {
    if (!this.estOutputUsd.isGreaterThan(0)) return true;
    if (!this.estInputUsd.isGreaterThan(0)) return false;
    return this.estOutputUsd.isLessThan(this.estInputUsd.times(FEE_ALARM_RATIO));
  }
}
