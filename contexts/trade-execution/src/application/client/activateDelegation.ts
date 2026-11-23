// 手机端委托授权的编排（SIGLA-1828 / 1829，ADR-0188 §2.4 步骤 1 / 3 / 6）：
// - 激活 / 续期：向所有者 DO 取签发请求（已有在用委托 ⇒ 服务端给 rotate；已有 requested 的原样拿回、断点续签）→ 壳的签名器
//  （本机金库验 attestation → 原生确认面 → 只签不发）→ 可选闸（电脑转来的待签请求在此认领）→ builder fee 未批时本机先提交它
//   → 签名交回 DO 提交。
// - 停用：DO 当场销毁委托 key（生效点）并给撤销请求 → 签 → 交回；签名失败 / 取消 ⇒ 告诉 DO 放弃（实体落 revoked）。
// 签名器由壳注入：本 context 不碰 master 签名器，也不知道金库。React-free。
import type { Delegation } from "../../domain/entities/delegation";
import type { AttestedAgentAuthorization } from "../../domain/value-objects/agentAuthorization";
import {
  DelegationError,
  type SignedAgentApproval,
} from "../../infrastructure/client/delegationApi";

/** 壳注入的签名器：照 attested 请求签 `approveAgent`（builder fee 未批时同批追加），不提交。 */
export type DelegationApprovalSigner = (request: AttestedAgentAuthorization) => Promise<{
  readonly approval: SignedAgentApproval;
  /** 同批签了 builder fee ⇒ 本机提交它的入口；已批过 ⇒ null。 */
  readonly submitBuilderFee: (() => Promise<void>) | null;
}>;

export interface DelegationEndpoints {
  issue(): Promise<AttestedAgentAuthorization>;
  /**
   * 可选闸：签好之后、任何上链（builder fee）与交回 DO 之前调用；抛 ⇒ 一步都不提交。
   * 电脑转来的待签请求用它结掉 inbox 那条（SIGLA-2117）；手机本地发起不注入。
   */
  authorize?(requestId: string, signed: SignedAgentApproval): Promise<void>;
  submit(requestId: string, signed: SignedAgentApproval): Promise<Delegation>;
}

export interface RevokeEndpoints {
  revoke(): Promise<AttestedAgentAuthorization | null>;
  submit(requestId: string, signed: SignedAgentApproval): Promise<Delegation>;
  abandon(requestId: string): Promise<Delegation>;
}

/**
 * 跑一遍激活 / 续期。顺序：签 → `authorize` 闸（有则过，抛即停、什么都没上链）→ builder fee → 交回 DO。
 * builder fee 先于 approveAgent 交回 DO 提交：bot 下单要注入 builder fee，委托一旦 active 就必须能用；
 * builder fee 提交失败（如没入金）即停，请求留在 requested、可重签。用户在原生面取消 / 金库拒签原样抛给调用方。
 * HL 回地址已被占用 ⇒ 服务端已弃 key 并重签发，照新请求再签一次（只重来一次）。
 */
export async function activateDelegation(
  endpoints: DelegationEndpoints,
  sign: DelegationApprovalSigner,
): Promise<Delegation> {
  const attested = await endpoints.issue();
  try {
    return await signAndSubmit(endpoints, sign, attested);
  } catch (error) {
    if (
      !(error instanceof DelegationError) ||
      error.failure !== "agent_already_used" ||
      error.reissued === null
    )
      throw error;
    return signAndSubmit(endpoints, sign, error.reissued);
  }
}

async function signAndSubmit(
  endpoints: DelegationEndpoints,
  sign: DelegationApprovalSigner,
  attested: AttestedAgentAuthorization,
): Promise<Delegation> {
  const signed = await sign(attested);
  // 闸先于 builder fee：它一旦上链就收不回，闸后判会留孤儿授权（SIGLA-2117）
  await endpoints.authorize?.(attested.request.requestId, signed.approval);
  if (signed.submitBuilderFee !== null) await signed.submitBuilderFee();
  return endpoints.submit(attested.request.requestId, signed.approval);
}

/**
 * 停用 bot 交易。DO 收到撤销即销毁委托 key——这一步成功停用就已生效；之后的链上顶替只是收口：
 * 签名失败 / 取消 ⇒ 告诉 DO 放弃（落 revoked）后原样抛（调用方据此判定要不要提示）；交回后 HL 拒绝 / 不可达也已在 DO 收口，
 * 不再抛——只有「旧地址还在注销」照抛（撤销仍在收口，稍后可再签）。没有链上授权要收口 ⇒ 不弹确认面。
 */
export async function revokeDelegation(
  endpoints: RevokeEndpoints,
  sign: DelegationApprovalSigner,
): Promise<void> {
  const attested = await endpoints.revoke();
  if (attested === null) return;
  const { requestId } = attested.request;
  let approval: SignedAgentApproval;
  try {
    ({ approval } = await sign(attested));
  } catch (error) {
    await endpoints.abandon(requestId).catch(() => undefined);
    throw error;
  }
  await endpoints.submit(requestId, approval).catch((error: unknown) => {
    // HL 还在注销上一次顶替的旧地址（nonce 已没）：如实告诉调用方，稍后可再签同一份撤销请求；其它结局 DO 已收口
    if (error instanceof DelegationError && error.failure === "pending_agent_removal") throw error;
  });
}
