/**
 * UnitWithdrawExecutor — Unit 提现的 `spotSend` 执行器（SIGLA-876 AC3）。
 *
 * 官方裁决（ADR-0145）：Unit 提现由 master wallet 签 `spotSend`
 * （`HyperliquidTransaction:SpotSend`），不是 Core Token Send 用的 `sendAsset`——收款方是
 * Unit protocol address（`useUnitWithdrawAddress` 单独解析，直接信 Unit 返回值，ADR-0146），本执行器
 * 只管「解析好的地址 + 金额」怎么签出去。金额 / 精度 / wire token 字段复用 Core Token Send
 * 的资产计算（`normalizeCoreTokenSendAmount`，同一份 `<l1Name>:<tokenId>` 编码规则），写失败
 * 落地口径复用既有 `dispatchWithdrawWrite` 三档分类（与 USDC 提现同一套语义）。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#core-spot-transfer
 */
import type BigNumber from "bignumber.js";

import type { Address, Numeric } from "@sigla/shared-kernel";

import {
  normalizeCoreTokenSendAmount,
  type CoreTokenSendSpotAsset,
} from "../../domain/core-token-send/CoreTokenSendAsset";
import { validateUnitWithdrawAmount } from "../../domain/unit/unitWithdrawAmount";
import { WithdrawWriteError } from "../../domain/withdraw/WithdrawError";
import { dispatchWithdrawWrite } from "../withdraw/withdrawDispatch";

export interface UnitWithdrawExchange {
  spotSend(params: { destination: Address; token: string; amount: string }): Promise<unknown>;
}

export interface ExecuteUnitWithdrawParams {
  readonly exchange: UnitWithdrawExchange;
  /** 要发送的 HyperCore spot token（Unit 铸造的 U 前缀 wrapped token，如 UBTC）。 */
  readonly asset: CoreTokenSendSpotAsset;
  /** `useUnitWithdrawAddress` 解析出的 Unit protocol address（Unit `/gen` 返回值）。 */
  readonly protocolAddress: Address;
  /** 用户输入的 human 金额。 */
  readonly amount: string;
  /** 已量化的可用额度上限（该 token 的 spot `total − hold`）。 */
  readonly maximum: BigNumber;
  /** Unit 报的最小提现额；null = 读不到，fail closed 拒绝（对照 USDC `WithdrawExecutor` 的最小额复查）。 */
  readonly minimum: Numeric | null;
}

export interface UnitWithdrawResult {
  readonly amount: string;
  readonly destination: Address;
}

export async function executeUnitWithdraw({
  exchange,
  asset,
  protocolAddress,
  amount,
  maximum,
  minimum,
}: ExecuteUnitWithdrawParams): Promise<UnitWithdrawResult> {
  // 金额非法（空 / NaN / 超额）在这里同步抛 RangeError——发生在任何 wire 调用之前，
  // 调用方按「preDispatch 语义」处理即可（不经 dispatchWithdrawWrite 也确定没发出去）。
  const normalizedAmount = normalizeCoreTokenSendAmount(asset, amount, maximum);
  // 最小额执行层复查：低于 Unit 最小额的提现会被 Unit 当作无效转账吞掉，不能只靠表单把关
  // （SIGLA-1398 包 B）。同一谓词，UI 与执行层不各写一份。
  const issue = validateUnitWithdrawAmount(asset, amount, maximum, minimum);
  if (issue === "below-minimum" || issue === "minimum-unavailable") {
    throw new WithdrawWriteError("preDispatch", `UnitWithdrawExecutor: ${issue}`);
  }

  await dispatchWithdrawWrite(() =>
    exchange.spotSend({
      destination: protocolAddress,
      token: asset.hyperliquidToken,
      amount: normalizedAmount,
    }),
  );

  return { amount: normalizedAmount, destination: protocolAddress };
}
