// 把 `@sigla/users` 的配对 / 待签编排接到本机：users API（凭本机 mobile 会话，token 只在请求栈里现读）、
// 金库批签、HL 读与 SDK 干跑。只认发起时那条会话（`UserSessionMetadata`）：期间切账户 / 重新登录 ⇒ 旧意图作废。
import type {
  DeviceSession,
  PairingScan,
  PhonePairingDeps,
  PhoneSignRequestDeps,
  UserLoginChallenge,
} from "@sigla/users";

import type { VaultPairingContext } from "../../../modules/sigla-key-vault/src";
import { userApiProvider } from "../users/userApiClient";
import { withUserData } from "../users/userDataAccess";
import type { UserSessionMetadata } from "../users/userSessionAccess";
import { preparePairingActions } from "./pairingChain";
import { signPairingBatch, signTypedDataBatch } from "./vaultBatchSigner";

export function listDeviceSessions(metadata: UserSessionMetadata): Promise<DeviceSession[]> {
  return withUserData(metadata, (api, token) => api.listDeviceSessions(token));
}

/** 原生确认窗配对样式的上下文：server `scan` 报来的电脑与顶替对象 + 本机账户名（ADR-0208 §3）。 */
function pairingContextOf(scan: PairingScan, accountName: string | null): VaultPairingContext {
  return {
    computer: scan.device.label,
    city: scan.device.city,
    sameNetwork: scan.sameNetwork,
    accountName,
    replacedComputer: scan.replace?.deviceLabel ?? null,
    replacedAgentName: scan.replace?.agentName ?? null,
  };
}

export function phonePairingDeps(
  metadata: UserSessionMetadata,
  pairingId: string,
  scan: PairingScan,
  accountName: string | null,
): PhonePairingDeps {
  const pairing = pairingContextOf(scan, accountName);
  return {
    now: () => Date.now(),
    createChallenge: (wallet): Promise<UserLoginChallenge> =>
      userApiProvider.forOrigin(metadata.apiOrigin).createLoginChallenge(wallet),
    prepareActions: preparePairingActions,
    signBatch: (wallet, login, actions) => signPairingBatch(wallet, login, actions, pairing),
    approve: ({ pairingId: id, ...body }) => {
      if (id !== pairingId) throw new Error("phonePairing: pairing changed mid-flow");
      return withUserData(metadata, (api, token) => api.approvePairing(token, id, body));
    },
  };
}

export function phoneSignRequestDeps(metadata: UserSessionMetadata): PhoneSignRequestDeps {
  return {
    signTypedData: signTypedDataBatch,
    submitSignatures: (requestId, signatures) =>
      withUserData(metadata, (api, token) => api.signSignRequest(token, requestId, signatures)),
    listSessions: () => listDeviceSessions(metadata),
    enqueueRemovals: (items) =>
      withUserData(metadata, (api, token) => api.enqueueAgentRemovals(token, items)),
    now: () => Date.now(),
    endSession: (sessionId) =>
      withUserData(metadata, (api, token) => api.endDeviceSession(token, sessionId)),
  };
}
