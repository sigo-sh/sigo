import BigNumber from "bignumber.js";

// 分批止盈（SIG-208，spec §14.4）各档占比之外、不由分档平掉而留在仓位里的部分（%）：100 − Σ qtyPercent。规则编辑器展示用
//（SIG-210 / SIG-212）；合计超过 100 由校验报 `take_profit_tier_total`。

export function unallocatedTierPercent(qtyPercents: readonly BigNumber[]): BigNumber {
  return qtyPercents.reduce((rest, qty) => rest.minus(qty), new BigNumber(100));
}
