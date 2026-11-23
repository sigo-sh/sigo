/**
 * useModifyOrderMutation（headless core）—— 改一笔挂单（HL `modify`，agent 签名）。
 *
 * 从壳搬回内核（ADR-0108 决策 7）：exchange repository 只准被折叠工厂与各 context 的
 * `headless/actions/` 引用，壳里不再出现 `useExchangeRepo`。**toast-free**——文案与渲染
 * 通道归壳（ADR-0049 决策 5）。
 *
 * 🔒 **终态分类归本 hook**（SIGLA-514，与 SIGLA-498 的 `useUpdateLeverage` 同一条口径）：
 * `mutateAsync` **永不 reject**，改吐 {@link ModifyOrderOutcome} 的 accepted / rejected / unknown
 * 三态。壳因此拿不到 transport 异常，也就不可能各自重新猜测「这次到底改进去没有」。
 *   - accepted：HL 已受理 ⇒ 回读权威挂单，投影里换成改后单（新 oid）。
 *   - rejected：HL 明确拒绝，或请求从未离开客户端（签名者未就绪 / schema 失败）⇒ 重试安全。
 *   - unknown：请求发出但没拿到确定 ack ⇒ 登记未确认写并起 reconcile，权威挂单里原 oid 消失
 *     （或窗口耗尽）前不许对同一 oid 再发 `modify`；同样回读权威挂单，好让收敛更快发生。
 *
 * 计划与拦截（noop / blocked）仍由 `prepareOpenOrderModify` 等纯函数在壳里先算，本 hook
 * 只负责「真发出去」这一步与终态归类。⚠️ 签名活路径——testnet QA 跑通方可上生产。
 */
import { useMutation } from "@tanstack/react-query";

import { useMasterAddress, useTradingSigner } from "@sigla/account";

import type { ModifyOrder } from "../../../application/order/modify/modifyOrderBody";
import type { ModifyOrderOutcome } from "../../../application/order/modify/modifyOrderOutcome";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import {
  classifyExchangeWriteError,
  exchangeWriteErrorMessage,
} from "../../../infrastructure/exchange/exchangeWriteAck";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { reconcileModifyOrderWrite, useModifyOrderWrites } from "../../stores/useModifyOrderWrites";
import { useRefreshPerpsAccounts } from "../account/usePerpsAccountRefresh";
import { useExchangeRepo } from "./useExchangeRepo";

export interface ModifyOrderMutationVars {
  readonly market: PerpMarket;
  readonly oid: number;
  readonly order: ModifyOrder;
}

export function useModifyOrderMutation() {
  const signer = useTradingSigner();
  // 权威挂单按**读账户身份**分片（ADR-0013），reconcile 必须按同一把钥匙取，否则会读到别人的挂单。
  const addr = useMasterAddress();
  const repo = useExchangeRepo(signer);
  const { openOrders } = usePerpsRuntime().account;
  const refreshAccountReads = useRefreshPerpsAccounts();
  const markUnconfirmed = useModifyOrderWrites((s) => s.markUnconfirmed);

  return useMutation<ModifyOrderOutcome, Error, ModifyOrderMutationVars>({
    mutationFn: async ({ market, oid, order }) => {
      // 签名者未就绪 = 请求根本没出去 ⇒ rejected（重试安全），不是「结果未知」。
      if (!repo) {
        return { kind: "rejected", oid, message: "useModifyOrderMutation: trading is not enabled" };
      }
      try {
        await repo.modifyOrder(market, { oid, order });
        return { kind: "accepted", oid };
      } catch (error) {
        const message = exchangeWriteErrorMessage(error);
        if (classifyExchangeWriteError(error) === "rejected") {
          return { kind: "rejected", oid, message };
        }
        markUnconfirmed(oid, { message });
        reconcileModifyOrderWrite({ openOrders, addr, oid });
        return { kind: "unknown", oid, message };
      }
    },
    // rejected 之外都要回读：unknown 同样可能已经生效，权威挂单正是判它的那把尺。
    onSuccess: (outcome) => {
      if (outcome.kind === "rejected") return;
      void refreshAccountReads(["openOrders"]);
    },
  });
}
