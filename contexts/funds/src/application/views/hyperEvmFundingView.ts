/**
 * HyperEVM route 与账户内 Core↔EVM 划转的展示投影（两壳共用，经 `/shell` 门）：余额向下取整到可转精度、
 * HYPE gas 数量串、提交前闸挡下的原因。口径归 domain；壳只拼文案。
 */
import type BigNumber from "bignumber.js";

import {
  floorCoreEvmTransferBalance,
  type CoreEvmTransferAsset,
} from "../../domain/CoreEvmTransferAsset";
import { formatHypeGas } from "../../domain/hypercore-spot/formatHypeGas";
import {
  HyperEvmWithdrawalBlockedError,
  type HyperEvmWithdrawalGateBlock,
} from "../../domain/withdraw/hyperEvmWithdrawalGate";

/**
 * 余额按该资产可转精度向下取整（负数按 0），不带千分位；余额未读到（null / undefined）⇒ null。
 * 同一屏有几处余额就各调一次。
 */
export function coreEvmTransferBalanceText(
  asset: CoreEvmTransferAsset,
  balance: BigNumber | null | undefined,
): string | null {
  return balance === null || balance === undefined
    ? null
    : floorCoreEvmTransferBalance(asset, balance);
}

/**
 * HyperEVM gas（HYPE 数量，8dp）带千分位；不是 quote 金额，不走 ADR-0132 四门。
 * 没有数（报价未回 / 无缺口）⇒ null。
 */
export function hypeGasText(value: BigNumber | null | undefined): string | null {
  return value === null || value === undefined ? null : formatHypeGas(value);
}

/** 提交前闸挡下的 HyperEVM 提现 ⇒ 挡下原因；其余失败（或无失败）⇒ null。 */
export function hyperEvmWithdrawalBlockOf(error: unknown): HyperEvmWithdrawalGateBlock | null {
  return error instanceof HyperEvmWithdrawalBlockedError ? error.reason : null;
}
