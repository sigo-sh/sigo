import { HTTPError } from "ky";

import { GrantRefusedError, requestBootstrapGrant } from "./account-api.ts";
import { browserDeviceLabel } from "./device-label.ts";
import { api, proveDevice } from "./environment-api.ts";
import type { RemoteEnvironment } from "./relay-route.ts";
import { EnvironmentNotInAccountError } from "./remote-connection.ts";

// 远程环境的接入（ADR-0002 代签流程）：已受信的设备凭自己的密钥直接换 AccessSession；
// 新设备先请中继为本设备公钥代签一次性 BootstrapGrant，再在端到端加密隧道里连同持钥证明交给环境兑换。

export type RemoteRefusal =
  /** 账号里没有这台电脑，或中继不肯为它代签。 */
  | "not_in_account"
  /** 环境拒绝了 grant（过期、已用、不属于这台电脑或这台设备）。 */
  | "grant_rejected"
  /** 这台设备在电脑上被撤销过，账号代签不能恢复。 */
  | "device_revoked";

export class RemoteAccessRefused extends Error {
  override name = "RemoteAccessRefused";
  readonly reason: RemoteRefusal;
  constructor(reason: RemoteRefusal) {
    super(`Remote access refused: ${reason}.`);
    this.reason = reason;
  }
}

async function errorCode(error: HTTPError) {
  const body: unknown = await error.response.json().catch(() => undefined);
  return typeof body === "object" && body && "error" in body ? body.error : undefined;
}

export async function joinRemoteEnvironment(
  remote: RemoteEnvironment,
  key: CryptoKeyPair,
  signal?: AbortSignal,
): Promise<void> {
  try {
    await api.post("/api/connect", {
      json: await proveDevice("connect", key, signal),
      ...(signal && { signal }),
    });
    return;
  } catch (error) {
    if (!(error instanceof HTTPError) || error.response.status !== 401) throw error;
  }
  const proof = await proveDevice("grant", key, signal);
  let grant: string;
  try {
    grant = await requestBootstrapGrant(remote.service, remote.environmentId, proof.key, signal);
  } catch (error) {
    if (error instanceof GrantRefusedError) throw new RemoteAccessRefused("not_in_account");
    throw error;
  }
  try {
    await api.post("/api/grant", {
      json: { ...proof, grant, device: browserDeviceLabel() },
      ...(signal && { signal }),
    });
  } catch (error) {
    if (error instanceof HTTPError && error.response.status === 403)
      throw new RemoteAccessRefused(
        (await errorCode(error)) === "device_revoked" ? "device_revoked" : "grant_rejected",
      );
    throw error;
  }
}

/** 远程接入失败的原因；不是接入被拒时返回 undefined。 */
export function remoteRefusal(error: unknown): RemoteRefusal | undefined {
  if (error instanceof RemoteAccessRefused) return error.reason;
  if (error instanceof EnvironmentNotInAccountError) return "not_in_account";
  return undefined;
}
