// 扫码登录的数据装配（ADR-0207 §4 §5，ADR-0208 §1 §4）：把 `runPairingLogin` 接到本机会话、HL 读与金库。
//
// 🔒 扫码只发一次：同一 `pairingId` 第二次 scan 会被 server 当重放拒（PAIRING_ALREADY_SCANNED），故扫码结果按
// `pairingId` × 会话缓存在 query cache 里（`fetchQuery` + 永不过期）——签批失败后「重试」复用它，不再重扫。
// 会话换了不复用：旧会话的扫码签不了（PAIRING_FORBIDDEN），新会话重扫得到「已用」，如实说明。
// 登录账户 = 扫码时的活跃账户，换了账户再签会被 server 拒（PAIRING_FORBIDDEN）。
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { approvePhonePairing } from "@sigla/users/shell";

import { openPushSubscription } from "../../../../platform/notifications/registerNotifications";
import { markComputersReviewed } from "../../../../platform/phone-signer/computerReview";
import { readPairingChainState } from "../../../../platform/phone-signer/pairingChain";
import { phonePairingDeps } from "../../../../platform/phone-signer/phoneSignerDeps";
import { withUserData } from "../../../../platform/users/userDataAccess";
import type { UserSessionMetadata } from "../../../../platform/users/userSessionAccess";
import { runPairingLogin } from "./pairingLogin";

export function usePairingLogin(input: {
  readonly pairingId: string;
  readonly metadata: UserSessionMetadata;
  /** 本机账户名：原生确认窗账户行（地址由 Rust 给）。 */
  readonly accountName: string | null;
  /** 配对成功后开通 `sign` 推送用的频道名与 locale。 */
  readonly signRequestsChannel: string;
  readonly locale: string;
}) {
  const queryClient = useQueryClient();
  const { pairingId, metadata } = input;
  return useMutation({
    mutationFn: () =>
      runPairingLogin({
        scan: () =>
          queryClient.fetchQuery({
            queryKey: ["pairing-scan", pairingId, metadata],
            queryFn: () =>
              withUserData(metadata, (api, token) => api.scanPairing(token, pairingId)),
            staleTime: Number.POSITIVE_INFINITY,
            gcTime: 5 * 60_000,
            retry: false,
          }),
        readiness: async () => {
          const chain = await readPairingChainState(metadata.walletAddress);
          return { funded: chain.funded, builderFeeApproved: chain.builderFeeApproved };
        },
        approve: async (scan, readiness) => {
          const result = await approvePhonePairing(
            phonePairingDeps(metadata, pairingId, scan, input.accountName),
            {
              pairingId,
              scanTicket: scan.scanTicket,
              wallet: metadata.walletAddress,
              agent: scan.agent,
              replace: scan.replace,
              readiness,
            },
          );
          // 本机亲手配对的电脑：之后不当成「恢复后发现的陌生电脑」提示。
          void markComputersReviewed(metadata.apiOrigin, metadata.walletAddress).catch(
            () => undefined,
          );
          // 电脑上之后的 master 动作都经待签请求送到这台手机：配对成功即开通 `sign` 推送（尽力；没开也有收件箱兜底）。
          void openPushSubscription(
            metadata,
            "sign",
            input.locale,
            input.signRequestsChannel,
          ).catch(() => undefined);
          return result;
        },
        decline: (scan) =>
          withUserData(metadata, (api, token) =>
            api.declinePairing(token, pairingId, scan.scanTicket),
          ),
      }),
  });
}
