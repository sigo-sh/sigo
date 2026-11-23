/**
 * useUnitWithdraw — Unit 提现 mutation hook（薄封装 `executeUnitWithdraw`，SIGLA-876 AC3）。
 *
 * wallet 由调用方传入（app 传 `useHyperliquidAuth().masterWallet`）；`protocolAddress` 必须是
 * `useUnitWithdrawAddress` 解析出的 Unit protocol address（直接信 Unit 返回值，ADR-0146）——本 hook
 * 只管把「解析好的地址 + 金额」签出去。与 `useWithdraw` 同构（同样不接 Account context 的共享 nonce，走 `createFundsExchange`
 * 默认的时间戳 nonce），保持两条提现路径的实现风格一致。
 */
import { useMutation, type UseMutationResult } from "@tanstack/react-query";
import type BigNumber from "bignumber.js";

import { usePlatformRuntime } from "@sigla/runtime-registry";
import type { Address, Numeric } from "@sigla/shared-kernel";

import type { CoreTokenSendSpotAsset } from "../../domain/core-token-send/CoreTokenSendAsset";
import { validateUnitWithdrawAmount } from "../../domain/unit/unitWithdrawAmount";
import { WithdrawWriteError } from "../../domain/withdraw/WithdrawError";
import type { FundsActionWallet } from "../../infrastructure/FundsExchangeClient";
import {
  executeUnitWithdraw,
  type UnitWithdrawResult,
} from "../../infrastructure/unit/UnitWithdrawExecutor";
import { useFundsIo } from "../providers/fundsIo";

export interface UseUnitWithdrawOptions {
  /** 发起提现的 master 钱包；未就绪传 null（mutate 时会抛错）。 */
  readonly wallet: FundsActionWallet | null;
  /** 要发送的 HyperCore spot token（壳按 capability.coreTokenName 查 Spot 元数据装配）。 */
  readonly asset: CoreTokenSendSpotAsset;
  /** 已量化的可用额度上限（该 token 的 spot `total − hold`）。 */
  readonly maximum: BigNumber;
  /** Unit 报的该资产最小提现额（`capability.minimum`）；null = 读不到，执行层按 fail closed 拒绝。 */
  readonly minimum: Numeric | null;
  /** `useUnitWithdrawAddress` 解析出的 Unit protocol address；null = 尚未解析完成，mutate 时会抛错。 */
  readonly protocolAddress: Address | null;
  /**
   * 写后回读（必填）：成功与失败都调，与 `useWithdraw` 同口径——失败也可能已发出（结果未知），
   * 不回读就会按陈旧 spot 余额重算可用额。
   */
  readonly afterWrite: () => void;
}

export interface UnitWithdrawVars {
  /** 用户输入的 human 金额。 */
  readonly amount: string;
}

export function useUnitWithdraw({
  wallet,
  asset,
  maximum,
  minimum,
  protocolAddress,
  afterWrite,
}: UseUnitWithdrawOptions): UseMutationResult<UnitWithdrawResult, Error, UnitWithdrawVars> {
  const { network } = usePlatformRuntime();
  const io = useFundsIo();
  return useMutation<UnitWithdrawResult, Error, UnitWithdrawVars>({
    mutationKey: ["funds", "unit-withdraw", asset.hyperliquidToken, protocolAddress],
    mutationFn: ({ amount }) => {
      // kill switch 执行层复查：与 `useFundingCapabilitySelection` 的 UI 投影同一谓词（SIGLA-1398 包 B）。
      if (!network.isUnitWithdrawEnabled()) {
        throw new WithdrawWriteError("preDispatch", "useUnitWithdraw: Unit withdraw is disabled");
      }
      if (!wallet) {
        throw new WithdrawWriteError("preDispatch", "useUnitWithdraw: master wallet not ready");
      }
      if (protocolAddress === null) {
        throw new WithdrawWriteError(
          "preDispatch",
          "useUnitWithdraw: protocol address not resolved",
        );
      }
      return executeUnitWithdraw({
        exchange: io.createExchange(network, wallet),
        asset,
        protocolAddress,
        amount,
        maximum,
        minimum,
      });
    },
    onSettled: () => {
      afterWrite();
    },
  });
}
