/**
 * Unit 第三方桥的提现表单投影（两壳共用，经 `/shell` 门）：目的地 / 金额校验、签名金额、链系约束、
 * 写失败落地口径。口径全在 domain/unit 与 core-token-send；壳只渲染。
 */
import type BigNumber from "bignumber.js";

import type { Network, Numeric } from "@sigla/shared-kernel";

import {
  coreTokenSendMaximum,
  type CoreTokenSendAsset,
} from "../../domain/core-token-send/CoreTokenSendAsset";
import {
  unitWithdrawSignedAmount,
  validateUnitWithdrawAmount,
  type UnitWithdrawAmountIssue,
} from "../../domain/unit/unitWithdrawAmount";
import {
  unitWithdrawDestinationNotice,
  validateUnitWithdrawDestination,
  type UnitWithdrawDestinationIssue,
  type UnitWithdrawDestinationNotice,
} from "../../domain/unit/unitWithdrawDestination";
import {
  withdrawSubmissionDisposition,
  type WithdrawSubmissionDisposition,
} from "../../domain/withdraw/WithdrawError";

export interface UnitWithdrawFormInput {
  /** 要发送的 spot token（未解析时壳传占位资产，`balanceReady` 恒为 false）。 */
  readonly asset: CoreTokenSendAsset;
  readonly total: Numeric;
  readonly hold: Numeric;
  /** capability manifest 的 `chain.id`（Unit `dstChain` 真值）。 */
  readonly chainId: string;
  readonly minimum: Numeric | null;
  readonly network: Network;
  /** 已 trim 的目的地外链地址。 */
  readonly destination: string;
  /** 用户输入的人类金额。 */
  readonly amount: string;
  /** 余额快照就绪（未就绪时 total 是占位 0，不出签名金额）。 */
  readonly balanceReady: boolean;
}

export interface UnitWithdrawFormView {
  /** 可发送上限（官方 Send 口径 total − hold）。 */
  readonly maximum: BigNumber;
  /** 空 ⇒ `empty`；否则按链系格式校验。 */
  readonly destinationIssue: UnitWithdrawDestinationIssue | null;
  /** 含 capability 最小额，按签名精度量化后比较。 */
  readonly amountIssue: UnitWithdrawAmountIssue | null;
  /** 确认页展示与 mutate 的签名金额（向下量化）；余额未就绪或金额非法 ⇒ null。 */
  readonly signedAmount: string | null;
  /** 目的地址的链系专属约束（如 ZEC 只收 transparent）。 */
  readonly destinationNotice: UnitWithdrawDestinationNotice | null;
}

/** Unit 提现输入段的校验与派生（两壳同一口径）。 */
export function unitWithdrawForm(input: UnitWithdrawFormInput): UnitWithdrawFormView {
  const { asset, chainId, destination, amount } = input;
  const maximum = coreTokenSendMaximum(asset, input.total, input.hold);
  const amountIssue = validateUnitWithdrawAmount(asset, amount, maximum, input.minimum);
  return {
    maximum,
    destinationIssue:
      destination.length === 0
        ? "empty"
        : validateUnitWithdrawDestination(chainId, destination, input.network),
    amountIssue,
    signedAmount:
      input.balanceReady && amountIssue === null ? unitWithdrawSignedAmount(asset, amount) : null,
    destinationNotice: unitWithdrawDestinationNotice(chainId),
  };
}

/** 提现写失败的落地口径（`unknown` = 结果不明、不给重试）；无失败 ⇒ null。 */
export function withdrawSubmissionDispositionOf(
  error: unknown,
): WithdrawSubmissionDisposition | null {
  return error === null || error === undefined ? null : withdrawSubmissionDisposition(error);
}
