/**
 * useUpdateLeverage — perps 写路径 hook：更新某 coin 的杠杆 / 保证金模式（HL `updateLeverage`）。
 * marginMode 切换与杠杆调整两个独立入口共用本 hook；调用方只传被编辑维度，未编辑维度由
 * `activeAssetData.leverage` 权威态补齐。权威态未就绪时不发写，避免本地缓存静默覆盖链上配置。
 *
 * 🔒 **提交与分类归内核**（ADR-0311，承 SIGLA-498）：`submit()` 永不 reject，结果一律 resolve 为
 * `PerpsTradingModeReceipt`（`submitTradingModeForReceipt` 经 account `runTrackedWrite`，分类器唯一）。
 *   - accepted：HL 已受理；同步乐观回写 per-coin 缓存后即出回执，account 回读放后台（失败只记日志）。
 *   - rejected：HL 明确拒绝——重试安全。
 *   - notSent：请求从未离开客户端（离线 / 签名者或权威态未就绪 / preDispatch）。
 *   - unknown（`tradingMode.unconfirmed`）：请求发出但没拿到确定 ack。此后 `awaitingConfirmation` 为真，
 *     直到 `(user, coin)` 的权威投影收敛到目标、或 reconcile 窗口耗尽为止；期间 `submit()` 只回放
 *     同一 unknown 回执，**不再发第二个 `updateLeverage`**。
 *
 * 未确认写与在飞写都存在 `(user, coin)` 键上（[[useTradingModeWrites]]），不留在实例 state：
 * 两个入口发的是**同一个** HL action，只挡住其中一个等于没挡（另一个会拿旧权威值把刚生效的
 * 改动写回去）；实例 state 还会跨切币误挡 / 误放行。
 *
 * 见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#update-leverage
 */
import { useMutation } from "@tanstack/react-query";

import { useTradingSigner } from "@sigla/account";
import type { Address } from "@sigla/shared-kernel";

import {
  submitTradingModeForReceipt,
  tradingModeNotSentReceipt,
  tradingModeUnconfirmedReceipt,
  type PerpsTradingModeReceipt,
} from "../../../application/margin/tradingModeReceipt";
import {
  isSameTradingModeCommand,
  planTradingModeUpdate,
  type TradingModeUpdateCommand,
  type TradingModeUpdatePlan,
} from "../../../application/margin/tradingModeUpdate";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import { tradeCapacityKey } from "../../../infrastructure/realtime/tradeCapacityFeed";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useTradingMode } from "../../stores/useTradingMode";
import {
  inFlightTradingModeWrite,
  reconcileTradingModeWrite,
  trackTradingModeWrite,
  tradingModeWriteKey,
  useTradingModeWrites,
} from "../../stores/useTradingModeWrites";
import { useRefreshPerpsAccounts } from "../account/usePerpsAccountRefresh";
import { useExchangeBundle } from "../order/useExchangeRepo";
import { useTradeCapacity } from "../order/useTradeCapacity";

export type UpdateLeverageVars = TradingModeUpdateCommand;

export interface TradingModeWriter {
  /** 发一次 Trading Mode 写；永不 reject，结果由回执表达。 */
  readonly submit: (command: TradingModeUpdateCommand) => Promise<PerpsTradingModeReceipt>;
  readonly isPending: boolean;
  /** 该 `(user, coin)` 有一次 unknown 的写还没收敛——期间禁止再发 `updateLeverage`。 */
  readonly awaitingConfirmation: boolean;
}

export function useUpdateLeverage(
  addr: Address | undefined,
  market: PerpMarket,
): TradingModeWriter {
  const signer = useTradingSigner();
  const { isOnline, tradeCapacity: capacityFeed } = usePerpsRuntime();
  const bundle = useExchangeBundle(signer);
  const refreshAccountReads = useRefreshPerpsAccounts();
  const setSelection = useTradingMode((s) => s.setSelection);
  const authoritative = useTradeCapacity(addr, market.coin)?.tradingMode;

  const writeKey = tradingModeWriteKey(addr, market.coin);
  const unconfirmed = useTradingModeWrites((s) => s.byKey[writeKey]);
  const markUnconfirmed = useTradingModeWrites((s) => s.markUnconfirmed);

  const mutation = useMutation<
    PerpsTradingModeReceipt,
    Error,
    { readonly command: TradingModeUpdateCommand; readonly plan: TradingModeUpdatePlan }
  >({
    mutationFn: ({ command, plan }) =>
      submitTradingModeForReceipt({
        coin: market.coin,
        command,
        plan,
        isOnline,
        submission: bundle
          ? {
              updateLeverage: (request) => bundle.repo.updateLeverage(market, request),
              // 受理后乐观回写 per-coin 缓存（同步段，回执出来前落定）+ 后台回读 account（让有仓的
              // Position 刷新成权威；内核不 await 它）。
              // selection 取本次计划而非重算——权威态若在飞行途中变化，重算会拿新权威配旧意图。
              afterAccepted: async (selection) => {
                try {
                  setSelection(market.coin, selection);
                } catch (error) {
                  // 本地缓存写失败（如 RN 无 localStorage 的持久化抛错）不挡权威回读：
                  // 回读才是让 Position 收敛到权威的那一步。
                  console.error("[useUpdateLeverage] optimistic selection write failed", error);
                }
                await refreshAccountReads(["account"]);
              },
              signerAddress: () => bundle.writer.signerAddress(),
            }
          : undefined,
      }),
  });

  const submit = (command: TradingModeUpdateCommand): Promise<PerpsTradingModeReceipt> => {
    const pending = inFlightTradingModeWrite(writeKey);
    if (pending !== undefined) {
      // 同一命令（同一帧连点 / 两入口发同一目标）复用那次提交的回执；别的命令不能拿它的回执
      // （否则保证金模式弹窗会拿到改杠杆的受理并关窗，而模式根本没发出）。两入口发的是同一个 HL
      // action，并发再发一个会拿旧权威值把在飞的改动写回去——故不发，回 notSent（可安全重试）。
      if (isSameTradingModeCommand(pending.command, command)) {
        return pending.submission as Promise<PerpsTradingModeReceipt>;
      }
      return Promise.resolve(
        tradingModeNotSentReceipt(
          "submission.notSent",
          { coin: market.coin, command },
          "Another trading mode update is in flight",
        ),
      );
    }
    if (unconfirmed !== undefined) {
      return Promise.resolve(
        tradingModeUnconfirmedReceipt({
          coin: market.coin,
          command,
          selection: unconfirmed.target,
        }),
      );
    }
    if (authoritative === undefined) {
      // 权威态未就绪 ⇒ 补不齐未编辑维度，宁可不发（同 planTradingModeUpdate 的守卫）：请求未发出。
      return Promise.resolve(
        tradingModeNotSentReceipt(
          "submission.notSent",
          { coin: market.coin, command },
          "Authoritative trading mode not ready",
        ),
      );
    }

    const plan = planTradingModeUpdate(authoritative, command);
    return trackTradingModeWrite(
      writeKey,
      command,
      mutation.mutateAsync({ command, plan }).then((receipt) => {
        if (receipt.status === "unknown") {
          markUnconfirmed(writeKey, { target: plan.selection });
          reconcileTradingModeWrite({
            feed: capacityFeed,
            capacityKey: tradeCapacityKey(addr, market.coin),
            writeKey,
            target: plan.selection,
          });
        }
        return receipt;
      }),
    );
  };

  return {
    submit,
    isPending: mutation.isPending,
    awaitingConfirmation: unconfirmed !== undefined,
  };
}
