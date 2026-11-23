import type {
  PairingAgent,
  PairingDevice,
  PairingEvent,
  PairingResult,
  PairingState,
} from "@sigla/users/server";

import type { PairingSession } from "./PairingSession";

/**
 * 登记结局：`opened` = 新开配对；`replayed` = 同编号同密钥、仍在创建态的重放（幂等，状态不动）；
 * `conflict` = 编号已被占（别的密钥 / 已推进 / 已结束）。
 */
export type PairingRegistration =
  | { readonly outcome: "opened" | "replayed"; readonly state: PairingState }
  | { readonly outcome: "conflict" };

/**
 * 路由侧看到的 RPC 面。直接用 DO stub 的推导类型会在递归 JSON 类型上无限展开（TS2589），
 * 故由 `pairingSession()` 收窄成这份显式接口；DO 类 `implements` 它，形状一致由编译器守。
 */
export interface PairingSessionRpc {
  register(input: {
    readonly pairingId: string;
    readonly webSecretHash: string;
    readonly device: PairingDevice;
    readonly agent: PairingAgent;
    readonly now: number;
  }): Promise<PairingRegistration>;
  apply(event: PairingEvent, now: number): Promise<PairingResult | null>;
  view(now: number): Promise<PairingState | null>;
  fetch(request: Request): Promise<Response>;
}

export function pairingSession(
  namespace: DurableObjectNamespace<PairingSession>,
  pairingId: string,
): PairingSessionRpc {
  // 先落到 unknown 再收窄：结构比较本身就会触发 TS2589。
  const stub: unknown = namespace.getByName(pairingId);
  return stub as PairingSessionRpc;
}
