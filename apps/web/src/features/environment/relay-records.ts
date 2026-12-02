import { workbenchProof, type EnvironmentClient } from "./environment-api.ts";
import { relaySessionKey } from "./remote-connection.ts";

// 经中继的终端数据通道（ADR-0028，SIGO-293）：数据通道 worker 要开某台远程电脑的传输时，主线程备好隧道材料——
// 账号给的环境公钥与 JWT、这台电脑的 AccessSession，以及用本设备密钥签的 observe 持钥证明（一次性，每次开通道重签）。
// 隧道本身由 worker 开，终端字节不经主线程。

export interface RelayRecordsOffer {
  readonly kind: "relay";
  readonly service: string;
  readonly environmentId: string;
  readonly pin: string;
  readonly credential: string;
  readonly session: string | null;
  readonly proof: string;
}

/** 远程电脑的数据通道材料；拿不到（账号会话失效、设备密钥没了、撤权后要不到挑战）时抛错。 */
export async function relayRecordsOffer(client: EnvironmentClient): Promise<RelayRecordsOffer> {
  const { target, connection } = client;
  if (target.via !== "relay" || !connection) throw new Error("Not a relay computer.");
  const [pin, credential, proof] = await Promise.all([
    connection.pin(),
    connection.credential(),
    workbenchProof(client, "observe"),
  ]);
  return {
    kind: "relay",
    service: target.service.href,
    environmentId: target.environmentId,
    pin,
    credential,
    session: sessionStorage.getItem(relaySessionKey(target)),
    proof: JSON.stringify(proof),
  };
}
