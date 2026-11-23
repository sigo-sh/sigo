import ky from "ky";

import type { DeviceSession } from "../../domain/device-sessions/deviceSession";
import type {
  InitiatedSignRequest,
  RedeemedPairing,
} from "../../domain/pairing/computerPairing.types";
import type { SignRequestKind } from "../../domain/sign-requests/signRequest";
import {
  decodeInitiatedSignRequest,
  decodeRedeemedPairing,
  decodeRegisteredPairing,
  decodeRenewedSession,
} from "./computerWire";
import { deviceSessionFromWire } from "./pairingWire";
import { mapUserApiError } from "./userApiErrorMapping";
import { bearerHeaders, createUserContractClient } from "./userContractClient";

/**
 * 电脑侧（Web / 桌面，ADR-0207）的用户 API：匿名登记配对、凭 Web 密钥兑换 / 取消，凭设备会话 Bearer
 * 发起手机待签请求、取结局、续期、退出。按 origin 构造（会话属于哪个 API 环境就用哪个）。
 *
 * 🔒 绝不在这里打印请求或响应：token、Web 密钥、签名都在里面。
 */
export interface ComputerApi {
  /**
   * 登记本机出的码（ADR-0207 修订 2026-11-06）：`pairingId` 须由 `webSecret` 推出（`pairingIdFromWebSecret`）。
   * 同编号同密钥重放幂等；返回 server 定的到期时间。
   */
  registerPairing(
    pairingId: string,
    input: {
      readonly webSecret: string;
      readonly client: "web" | "desktop";
      readonly agentAddress: string;
      readonly agentName: string;
    },
  ): Promise<{ readonly expiresAt: number }>;
  cancelPairing(pairingId: string, webSecret: string): Promise<void>;
  redeemPairing(pairingId: string, webSecret: string): Promise<RedeemedPairing>;
  /** 配对实时通道的 URL（凭据走 `Sec-WebSocket-Protocol: sigla.pairing, <webSecret>`）。 */
  pairingSocketUrl(pairingId: string): string;
  createSignRequest(
    token: string,
    kind: SignRequestKind,
    /** typed data 批（`{ actions }`）；`botDelegation` 是 attested 授权原文（`{ authorization }`）。 */
    payload: { readonly actions: readonly unknown[] } | { readonly authorization: unknown },
  ): Promise<InitiatedSignRequest>;
  readSignRequest(token: string, requestId: string): Promise<InitiatedSignRequest>;
  /** 待签实时通道的 URL（凭据走 `Sec-WebSocket-Protocol: sigla.bearer, <token>`）。 */
  signRequestSocketUrl(): string;
  renewSession(
    token: string,
    requestId: string,
  ): Promise<{ readonly expiresAt: number; readonly agentAddress: string }>;
  /** 结束本机设备会话（幂等；agent 撤销另由手机签的 `revokeDevice` 请求完成）。 */
  endSession(token: string): Promise<void>;
  /** 本人全部设备会话（设备页 / 现查本机会话是否仍有效：失效抛 401）。 */
  listSessions(token: string): Promise<DeviceSession[]>;
}

export const PAIRING_SOCKET_PROTOCOL = "sigla.pairing";
export const BEARER_SOCKET_PROTOCOL = "sigla.bearer";

const USER_API_PATH = "/api/user/v1";
const TIMEOUT_MS = 15_000;

export function createComputerApi(
  origin: string,
  options: { readonly fetch?: typeof globalThis.fetch } = {},
): ComputerApi {
  const url = (path: string) => `${origin}${USER_API_PATH}${path}`;
  const socketUrl = (path: string) => url(path).replace(/^http/, "ws");
  const segment = encodeURIComponent;
  const contract = createUserContractClient(origin, {
    timeoutMs: TIMEOUT_MS,
    fetch: options.fetch,
  });
  const base = (token?: string) => ({
    timeout: TIMEOUT_MS,
    retry: 0,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(token === undefined ? {} : { headers: { Authorization: `Bearer ${token}` } }),
  });

  async function send<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      throw await mapUserApiError(error);
    }
  }

  return {
    registerPairing: (pairingId, input) =>
      send(async () =>
        decodeRegisteredPairing(
          await ky.put(url(`/pairings/${segment(pairingId)}`), { ...base(), json: input }).json(),
        ),
      ),
    cancelPairing: (pairingId, webSecret) =>
      send(async () => {
        await ky.post(url(`/pairings/${segment(pairingId)}/cancel`), {
          ...base(),
          json: { webSecret },
        });
      }),
    redeemPairing: (pairingId, webSecret) =>
      send(async () =>
        decodeRedeemedPairing(
          await ky
            .post(url(`/pairings/${segment(pairingId)}/redeem`), { ...base(), json: { webSecret } })
            .json(),
        ),
      ),
    pairingSocketUrl: (pairingId) => socketUrl(`/pairings/${segment(pairingId)}/socket`),
    createSignRequest: (token, kind, payload) =>
      send(async () =>
        decodeInitiatedSignRequest(
          await ky
            .post(url("/me/sign-requests"), { ...base(token), json: { kind, payload } })
            .json(),
        ),
      ),
    readSignRequest: (token, requestId) =>
      send(async () =>
        decodeInitiatedSignRequest(
          await ky.get(url(`/me/sign-requests/${segment(requestId)}`), base(token)).json(),
        ),
      ),
    signRequestSocketUrl: () => socketUrl("/me/sign-requests/socket"),
    renewSession: (token, requestId) =>
      send(async () =>
        decodeRenewedSession(
          await ky
            .post(url("/me/sessions/current/renewal"), { ...base(token), json: { requestId } })
            .json(),
        ),
      ),
    endSession: (token) =>
      send(async () => {
        await ky.delete(url("/auth/session"), base(token));
      }),
    listSessions: (token) =>
      send(async () =>
        (await contract.listDeviceSessions({}, { headers: bearerHeaders(token) })).items.map(
          deviceSessionFromWire,
        ),
      ),
  };
}
