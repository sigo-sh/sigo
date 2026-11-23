/**
 * mapWithdrawalQuote — `POST /quote` DTO → domain `WithdrawalQuote` 的防腐边界 mapper（ACL）。
 *
 * 🔴 **DTO 不原样漏给壳**：线上还给 `appFeeLabel` / `appFeePercent` / `fillCost*` / `maxSlippage` /
 * `minReceived` / `quoteId` 等一串我们用不上的字段。整包透传的代价不是体积，是**壳会开始读它们**
 * ——尤其 `maxSlippage`：我们**无处可设滑点**（`/withdraw` 不吃 `quoteId`），把它渲出来就是在向
 * 用户承诺一个不存在的保护。
 *
 * 🔴 **缺 `estToTokenBaseUnit` → 整个报价作废（null）**，不做「有几项用几项」的部分兜底：
 * 报价的全部意义是回答「我最终能收到多少」，那一栏缺了，剩下的费用明细只是噪音。
 * 作废不阻断提交（决策 8），UI 两行置「—」。
 *
 * React-free（infrastructure 层铁律）。
 */
import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

import { WithdrawalQuote } from "../../domain/entities/WithdrawalQuote";
import type { BridgeQuoteDto } from "./bridgeDto";

export function mapWithdrawalQuote(
  dto: BridgeQuoteDto,
  toTokenDecimals: number,
): WithdrawalQuote | null {
  const baseUnit = dto.estToTokenBaseUnit;
  if (typeof baseUnit !== "string" || baseUnit.trim() === "") return null;

  const fee = dto.estFeeBreakdown ?? {};
  return new WithdrawalQuote({
    estToTokenBaseUnit: baseUnit.trim(),
    toTokenDecimals,
    // 金额类字段缺失兜 0 是安全的（少显示一个费用项），与 `minCheckoutUsd` 那种「门槛兜 0 =
    // 告诉用户多少都行」不同——这里兜 0 只会让费用**看起来更低**而到账额仍是上游给的真值。
    estInputUsd: dto.estInputUsd ?? 0,
    estOutputUsd: dto.estOutputUsd ?? 0,
    estCheckoutTimeMs: dto.estCheckoutTimeMs ?? 0,
    fees: {
      gasUsd: numeric(fee.gasUsd),
      serviceUsd: numeric(fee.appFeeUsd),
      swapImpactUsd: numeric(fee.swapImpactUsd),
      // 总额取上游给的口径，**不自行相加**（它还含 fill cost 等我们没取的项）。
      totalUsd: numeric(fee.totalImpactUsd),
    },
  });
}

/** 缺失 → 0（见上）。放在这里而不是 entity 里：entity 收的是已归一的 `NumericInput`。 */
function numeric(value: number | null | undefined): BigNumber {
  return safeBN(value ?? 0);
}
