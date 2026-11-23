// Web / 桌面发起、手机签的委托授权（SIGLA-1830，ADR-0207 / 0217 §5「建立只由 master 在手机签」）。
// - 电脑侧：向所有者 DO 签发（激活 / 续签）或停用（DO 当场销毁 key），把拿到的 attested 请求原文交给壳注入的 relay
//  （= 手机待签请求），等手机结局。电脑不签、不提交，没有本地签 `approveAgent` 的路径。
// - 手机侧：待签请求里的原文先核「是本机这个账户、这个网络的」，再走与手机本地发起同一条签名 + 交回 DO 的编排；
//   签好后、任何上链（builder fee）与交回前先用那条 `approveAgent` 签名结掉待签请求（过期 / 已取消即拦下）。拒绝 ⇒ 告诉 DO 放弃这份请求。
// React-free。
import type { ToolNetwork } from "@sigla/agent-tooling";

import type { AttestedAgentAuthorization } from "../../domain/value-objects/agentAuthorization";
import {
  decodeAttestedAgentAuthorization,
  DelegationError,
  type DelegationApiFailure,
  type SignedAgentApproval,
} from "../../infrastructure/client/delegationApi";
import {
  activateDelegation,
  type DelegationApprovalSigner,
  type RevokeEndpoints,
} from "./activateDelegation";

/** 壳注入：把 attested 请求原文送到配对手机，手机批准即 resolve；拒绝 / 过期原样抛。 */
export type DelegationPhoneRelay = (authorization: AttestedAgentAuthorization) => Promise<void>;

/** 电脑：激活 / 续期（DO 已有 requested 的原样拿回——手机上那条过期后再点，签的仍是同一份）。 */
export async function requestDelegationOnPhone(
  issue: () => Promise<AttestedAgentAuthorization>,
  relay: DelegationPhoneRelay,
): Promise<void> {
  await relay(await issue());
}

/**
 * 电脑：停用。DO 收到即销毁 key（生效点，bot 当场停写）；链上顶替请求再送手机收口。手机拒绝 / 过期由手机侧放弃或 DO 到期收口，
 * 都不影响已经生效的停用。链上本无授权 ⇒ 不打扰手机。
 */
export async function revokeDelegationOnPhone(
  revoke: () => Promise<AttestedAgentAuthorization | null>,
  relay: DelegationPhoneRelay,
): Promise<void> {
  const attested = await revoke();
  if (attested !== null) await relay(attested);
}

/**
 * 手机：从待签请求 payload 取出可由本机签的授权原文。形状不对、不是本账户（多账户手机切到了别的账户）或不是当前网络 ⇒ null，
 * 确认面不给签（金库另按原文验 attestation，DO 另核签名者，三道各验各的）。
 */
export function delegationRequestFor(
  payload: unknown,
  signer: { readonly walletAddress: string; readonly network: ToolNetwork },
): AttestedAgentAuthorization | null {
  const raw =
    typeof payload === "object" && payload !== null && "authorization" in payload
      ? payload.authorization
      : null;
  const attested = decodeAttestedAgentAuthorization(raw);
  if (attested === null) return null;
  return attested.request.master.toLowerCase() === signer.walletAddress.toLowerCase() &&
    attested.request.network === signer.network
    ? attested
    : null;
}

export type PhoneDelegationEndpoints = Pick<RevokeEndpoints, "submit" | "abandon">;

/**
 * 手机：签 → 认领待签请求 → （builder fee）→ 交回 DO。`claim` 是壳注入的闸（= 用这条签名结掉 inbox 里那条请求）：请求已过期 /
 * 电脑已取消 / 别的手机先签 ⇒ 它抛，builder fee 不上链、DO 一步都不交——电脑那头说「已过期」就真的什么都没生效。
 * 闸只在第一次签好后过一次（地址被占用时 DO 已重签发，同一次批准里照新请求重签再交，不再认领）。
 *
 * - 激活 / 续签同 `activateDelegation`，`claim` 作它的 `authorize` 闸注入：认领先于 builder fee（SIGLA-2117）、
 *   地址被占用重签一次。认领成功而 builder fee 失败（如未入金）⇒ 错误照抛，DO 那份仍 requested，电脑再点激活可重送。
 * - 撤销：签不成（Face ID 取消）原样抛，**不**放弃——待签请求还开着，可以再试；不签就由拒绝或 DO 到期收口（key 早已销毁）。
 *   交回后 HL 拒绝 / 不可达 DO 已收口，只有「旧地址还在注销」照抛（稍后再签同一份）。
 */
export async function approveDelegationOnPhone(
  endpoints: PhoneDelegationEndpoints,
  sign: DelegationApprovalSigner,
  attested: AttestedAgentAuthorization,
  claim: (approval: SignedAgentApproval) => Promise<void>,
): Promise<void> {
  if (attested.request.kind !== "revoke") {
    let claimed = false;
    await activateDelegation(
      {
        issue: () => Promise.resolve(attested),
        authorize: async (_requestId, signed) => {
          if (claimed) return;
          await claim(signed);
          claimed = true;
        },
        submit: (requestId, signed) => endpoints.submit(requestId, signed),
      },
      sign,
    );
    return;
  }
  const { approval } = await sign(attested);
  await claim(approval);
  await endpoints.submit(attested.request.requestId, approval).catch((error: unknown) => {
    if (error instanceof DelegationError && error.failure === "pending_agent_removal") throw error;
  });
}

/** 已收口的请求（不在 / 已提交）：放弃无事可做，不算失败。 */
const SETTLED: ReadonlySet<DelegationApiFailure> = new Set<DelegationApiFailure>([
  "request_not_found",
  "already_submitted",
]);

/**
 * 手机：拒绝 ⇒ 放弃这份未提交的请求（停用的 key 早已销毁，DO 落 revoked；激活 / 续签照旧不生效）。已收口的不再报错，
 * 网络等其它失败照抛（让用户重试）。
 */
export async function rejectDelegationOnPhone(
  endpoints: Pick<PhoneDelegationEndpoints, "abandon">,
  attested: AttestedAgentAuthorization,
): Promise<void> {
  await endpoints.abandon(attested.request.requestId).catch((error: unknown) => {
    if (!(error instanceof DelegationError && SETTLED.has(error.failure))) throw error;
  });
}
