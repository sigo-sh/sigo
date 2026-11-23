/**
 * coreTokenSendGate —— Destination Pre-Transfer Check 的判定（纯函数）。
 *
 * 它是转账语义的一部分，不是可选的 UI 装饰：三档结果互斥且穷尽。
 *   - `isSanctioned` → 拒发，不进签名；
 *   - `fee ≠ 0` 或 `userHasSentTx === false` → 先要用户显式确认（费用读返回值，不写死）；
 *   - 两者皆无 → 直签，不弹任何确认框。
 *
 * `userExists` 与 `userHasSentTx` 是两个字段：前者只说明账户在 HL 有记录，后者才是「这个地址
 * 自己发过交易」——只有后者进判定。
 */
import BigNumber from "bignumber.js";

export interface DestinationPreTransferCheck {
  /** 激活费（USDC）；目的地在 HL 不存在时实测为 1.0。`null` = 接口给了不可解析的值。 */
  readonly feeUsdc: BigNumber | null;
  readonly isSanctioned: boolean;
  readonly userExists: boolean;
  readonly userHasSentTx: boolean;
}

export type CoreTokenSendGate =
  | { readonly kind: "blocked" }
  | {
      readonly kind: "confirm";
      /** 只在费用已知且非零时有值；未知或为零一律 null——绝不编一个接口没给的数字。 */
      readonly feeUsdc: BigNumber | null;
      readonly isNewDestination: boolean;
    }
  | { readonly kind: "proceed" };

export function decideCoreTokenSendGate(check: DestinationPreTransferCheck): CoreTokenSendGate {
  if (check.isSanctioned) return { kind: "blocked" };
  // 费用不可解析时按「有费用」处理：宁可多一次显式确认，也不静默扣钱——但不编金额。
  const hasFee = check.feeUsdc === null || !check.feeUsdc.isZero();
  const isNewDestination = !check.userHasSentTx;
  if (!hasFee && !isNewDestination) return { kind: "proceed" };
  return {
    kind: "confirm",
    feeUsdc: check.feeUsdc !== null && !check.feeUsdc.isZero() ? check.feeUsdc : null,
    isNewDestination,
  };
}

export function toDestinationPreTransferCheck(raw: {
  readonly fee: string;
  readonly isSanctioned: boolean;
  readonly userExists: boolean;
  readonly userHasSentTx: boolean;
}): DestinationPreTransferCheck {
  const fee = new BigNumber(raw.fee);
  return {
    feeUsdc: fee.isFinite() ? fee : null,
    isSanctioned: raw.isSanctioned,
    userExists: raw.userExists,
    userHasSentTx: raw.userHasSentTx,
  };
}
