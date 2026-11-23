// 电脑待签请求的直弹决定（ADR-0250 §5）：推送点开 / 前台实时通道 / 收件箱点开三处共用——没有 RN 预览 sheet，
// 直接调金库原生确认窗（一次点击 + Face ID）。电脑名作为非签名上下文随批递给原生，标注「Reported by the computer」。
// 原生窗上的 Cancel = 拒绝：上报 reject，电脑端显示「已在手机上拒绝」；金库策略整批拒签（不亮窗）同样按拒绝上报，
// 重试必然再拒。请求已关闭（过期 / 已处理）只提示；其余失败（网络 / Face ID 没过）留在收件箱，可再点一次重试。
import { useRef } from "react";
import { useLingui } from "@lingui/react/macro";

import {
  classifyWalletError,
  isSigningPolicyRejected,
  isVaultAuthenticationFailed,
} from "@sigla/account/shell";
import { useDelegationPhoneDecision } from "@sigla/trade-execution";
import { delegationRequestFor } from "@sigla/trade-execution/shell";
import type { PhoneSignRequest } from "@sigla/users";
import { UserApiError } from "@sigla/users/shell";
import type { BatchRequester } from "@sigla/wallet";

import { platformRuntime } from "../../../../boot/platformRuntime";
import { notify } from "../../../../platform/feedback/feedback";
import { requesterOf } from "../../../../platform/phone-signer/vaultBatchSigner";
import { withUserData } from "../../../../platform/users/userDataAccess";
import type { UserSessionMetadata } from "../../../../platform/users/userSessionAccess";
import { delegationFailureOf } from "../../../bot/delegation/delegationFailure";
import { botDelegationSigner } from "../../../bot/delegation/signBotDelegation";
import { useSignRequestDecision } from "./useSignRequests";

let queue: Promise<void> = Promise.resolve();
const inFlight = new Map<string, Promise<SignRequestOutcome>>();

export type SignRequestOutcome = "approved" | "rejected" | "closed" | "failed";

/** 待签请求已不在开着的状态（过期 410 / 已处理或电脑已退出 409 / 不在 404，或 bot 链路报请求已失效）。 */
function requestClosed(error: unknown): boolean {
  if (!(error instanceof UserApiError)) return false;
  const status = error.status ?? 0;
  return (
    status === 404 ||
    status === 409 ||
    status === 410 ||
    error.serverCode === "SIGN_REQUEST_CLOSED" ||
    error.serverCode === "SIGN_REQUEST_NOT_FOUND"
  );
}

function isRequestClosed(error: unknown): boolean {
  return requestClosed(error) || delegationFailureOf(error) === "expired";
}

/** 拒绝时结掉待签请求：已经关了就不算失败（电脑那头已有结局）；网络错误照抛。 */
async function settleRejected(call: Promise<unknown>): Promise<void> {
  await call.catch((error: unknown) => {
    if (!requestClosed(error)) throw error;
  });
}

export function useDecideSignRequest(metadata: UserSessionMetadata) {
  const { t } = useLingui();
  const { approve, reject } = useSignRequestDecision(metadata);
  // bot 委托的签名器与待签回执在 hook 里一次性装好，当前处理的那条请求经 ref 递入（decide 串行调用）
  const active = useRef<PhoneSignRequest | null>(null);
  const bot = useDelegationPhoneDecision(
    metadata,
    (attested) => {
      const initiator = active.current?.initiator;
      const requester: BatchRequester | undefined =
        initiator === undefined ? undefined : requesterOf(initiator);
      return botDelegationSigner(metadata.walletAddress, requester)(attested);
    },
    {
      // 闸：待签请求已过期 / 电脑已取消 / 别的手机先签 ⇒ 这里抛，DO 一步都不交
      approved: (receipt) =>
        withUserData(metadata, (api, token) =>
          api.signSignRequest(token, requestIdOf(active.current), [receipt.signature]),
        ),
      rejected: () =>
        settleRejected(
          withUserData(metadata, (api, token) =>
            api.rejectSignRequest(token, requestIdOf(active.current)),
          ),
        ),
    },
  );

  const attestedOf = (request: PhoneSignRequest) =>
    delegationRequestFor(request.payload, {
      walletAddress: metadata.walletAddress,
      network: platformRuntime.network.getCurrentNetwork(),
    });

  const rejectRequest = async (request: PhoneSignRequest): Promise<void> => {
    if (request.kind !== "botDelegation") {
      await settleRejected(reject.mutateAsync(request));
      return;
    }
    const attested = attestedOf(request);
    await bot.reject.mutateAsync(attested);
  };

  const approveRequest = async (request: PhoneSignRequest): Promise<void> => {
    if (request.kind !== "botDelegation") {
      await approve.mutateAsync(request);
      return;
    }
    const attested = attestedOf(request);
    // 原文不是本账户 / 本网络的：不签，按拒绝上报
    if (attested === null) throw new UnsignableRequestError();
    await bot.approve.mutateAsync(attested);
  };

  /** 取消 / 不可签 ⇒ 上报拒绝；上报没成功（网络）时请求仍在收件箱，可再试。 */
  const rejectAndNotify = async (request: PhoneSignRequest): Promise<SignRequestOutcome> => {
    try {
      await rejectRequest(request);
    } catch {
      notify(t`Couldn’t reject the request. Try again.`, "error");
      return "failed";
    }
    notify(t`Nothing was signed. The computer shows that you declined.`, "info");
    return "rejected";
  };

  /** 签失败（非取消 / 非已关闭）的提示：bot 委托沿用原有分档文案，HL 请求只区分 Face ID 没过。 */
  const failureText = (error: unknown): string => {
    if (isVaultAuthenticationFailed(error))
      return t`Couldn’t confirm it’s you, so nothing was signed. Try again.`;
    switch (delegationFailureOf(error)) {
      case "unfunded":
        return t`Deposit to this account first, then try again.`;
      case "confirming":
        return t`Hyperliquid hasn’t confirmed yet. Check back in a moment.`;
      case "busy":
        return t`Hyperliquid is still finishing a previous change. Try again in a minute.`;
      case "agentLimit":
        return t`Hyperliquid has no free agent slot for this account. Log out a computer in Devices to free one.`;
      default:
        return t`Couldn’t approve the request. Try again.`;
    }
  };

  /** 弹原生窗签；返回结局并按结局给一句 toast（原生窗之后回到的是原来的屏）。 */
  const decideOne = async (request: PhoneSignRequest): Promise<SignRequestOutcome> => {
    active.current = request;
    try {
      await approveRequest(request);
      notify(t({ message: "Approved", context: "sign-request-decision" }), "success");
      return "approved";
    } catch (error) {
      if (
        error instanceof UnsignableRequestError ||
        isSigningPolicyRejected(error) ||
        classifyWalletError(error) === "userRejected"
      )
        return await rejectAndNotify(request);
      if (isRequestClosed(error)) {
        notify(t`This request was already handled, or the computer logged out.`, "warning");
        return "closed";
      }
      notify(failureText(error), "error");
      return "failed";
    } finally {
      active.current = null;
    }
  };

  // 原生窗一次只亮一个：收件箱点击与实时通道同时来时排队，前一个收口再弹下一个
  // 同一条请求已在排队 / 进行中（实时通道刚弹、用户又点了收件箱那行）：并入同一次，不再弹第二遍 Face ID
  const decide = (request: PhoneSignRequest): Promise<SignRequestOutcome> => {
    const existing = inFlight.get(request.requestId);
    if (existing !== undefined) return existing;
    const run = queue.then(() => decideOne(request));
    inFlight.set(request.requestId, run);
    void run.finally(() => inFlight.delete(request.requestId));
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  return { decide };
}

class UnsignableRequestError extends Error {}

function requestIdOf(request: PhoneSignRequest | null): string {
  if (request === null) throw new Error("sign request: no active request");
  return request.requestId;
}
