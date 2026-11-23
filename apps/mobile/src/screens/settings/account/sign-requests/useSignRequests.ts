// 手机待签请求的数据装配（ADR-0207 §2）：收件箱拉取（推送 / 实时通道的兜底）+ 批准 / 拒绝。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { PhoneSignRequest } from "@sigla/users";
import { approvePhoneSignRequest } from "@sigla/users/shell";

import { phoneSignRequestDeps } from "../../../../platform/phone-signer/phoneSignerDeps";
import { withUserData } from "../../../../platform/users/userDataAccess";
import type { UserSessionMetadata } from "../../../../platform/users/userSessionAccess";

export function signRequestsQueryKey(metadata: UserSessionMetadata | null) {
  return ["phone-sign-requests", metadata] as const;
}

/** `metadata = null`（本机没有 users 会话）= 不读也不发请求；给「抽屉红点」这类没有会话也要渲染的消费点用。 */
export function usePendingSignRequests(metadata: UserSessionMetadata | null) {
  return useQuery({
    queryKey: signRequestsQueryKey(metadata),
    queryFn: () => {
      if (metadata === null) throw new Error("pending sign requests require a user session");
      return withUserData(metadata, (api, token) => api.pendingSignRequests(token));
    },
    enabled: metadata !== null,
    retry: 1,
    gcTime: 0,
  });
}

export function useSignRequestDecision(metadata: UserSessionMetadata) {
  const client = useQueryClient();
  const settle = () => client.invalidateQueries({ queryKey: signRequestsQueryKey(metadata) });
  const approve = useMutation({
    mutationFn: (request: PhoneSignRequest) =>
      approvePhoneSignRequest(phoneSignRequestDeps(metadata), {
        wallet: metadata.walletAddress,
        request,
      }),
    onSettled: settle,
  });
  const reject = useMutation({
    mutationFn: (request: PhoneSignRequest) =>
      withUserData(metadata, (api, token) => api.rejectSignRequest(token, request.requestId)),
    onSettled: settle,
  });
  return { approve, reject };
}
