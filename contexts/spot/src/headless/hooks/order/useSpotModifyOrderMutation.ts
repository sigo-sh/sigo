/**
 * useSpotModifyOrderMutation（headless core）—— 改一笔 spot 挂单（HL `modify`，agent 签名，SIGLA-1238）。
 *
 * 镜像 perps `useModifyOrderMutation`（SIGLA-514）：**toast-free**，且 `mutateAsync` **永不 reject**，
 * 改吐 {@link SpotModifyOrderOutcome} 的 accepted / rejected / unknown 三态，壳拿不到 transport 异常，
 * 也就不可能各自重新猜测「这次到底改进去没有」。
 *   - accepted：HL 已受理 ⇒ 权威挂单靠 WS 下一帧换成改后单（新 oid），不乐观改写。
 *   - rejected：HL 明确拒绝，或请求从未离开客户端（签名者未就绪 / schema 失败）⇒ 重试安全。
 *   - unknown：请求发出但没拿到确定 ack ⇒ 登记未确认写并起 reconcile，权威挂单里原 oid 消失
 *     （或窗口耗尽）前不许对同一 oid 再发 `modify`。
 *
 * ⚠️ 签名活路径——testnet QA 跑通方可上生产。
 */
import { useMutation } from "@tanstack/react-query";

import type { TradingSigner } from "@sigla/account";

import type { SpotModifyOrder } from "../../../application/order/modify/prepareSpotOpenOrderModify";
import type { SpotModifyOrderOutcome } from "../../../application/order/modify/spotModifyOrderOutcome";
import type { SpotMarket } from "../../../domain/entities/SpotMarket";
import {
  classifySpotWriteError,
  spotWriteErrorMessage,
} from "../../../infrastructure/exchange/spotWriteAck";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";
import {
  reconcileSpotModifyOrderWrite,
  useSpotModifyOrderWrites,
} from "../../stores/useSpotModifyOrderWrites";
import { useSpotExchangeRepo } from "./useSpotExchangeRepo";

export interface SpotModifyOrderMutationVars {
  readonly market: SpotMarket;
  readonly oid: number;
  readonly order: SpotModifyOrder;
}

export function useSpotModifyOrderMutation(signer: TradingSigner | undefined) {
  const repo = useSpotExchangeRepo(signer);
  const runtime = useSpotRuntime();
  const markUnconfirmed = useSpotModifyOrderWrites((s) => s.markUnconfirmed);

  return useMutation<SpotModifyOrderOutcome, Error, SpotModifyOrderMutationVars>({
    mutationFn: async ({ market, oid, order }) => {
      // 签名者未就绪 = 请求根本没出去 ⇒ rejected（重试安全），不是「结果未知」。
      if (!repo || !signer) {
        return {
          kind: "rejected",
          oid,
          message: "useSpotModifyOrderMutation: trading is not enabled",
        };
      }
      try {
        await repo.modifyOrder(market, { oid, order });
        return { kind: "accepted", oid };
      } catch (error) {
        const message = spotWriteErrorMessage(error);
        if (classifySpotWriteError(error) === "rejected") return { kind: "rejected", oid, message };
        markUnconfirmed(oid, { message });
        reconcileSpotModifyOrderWrite({ runtime, addr: signer.accountAddress, oid });
        return { kind: "unknown", oid, message };
      }
    },
  });
}
