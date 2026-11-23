import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";

import type { ToolNetwork } from "@sigla/agent-tooling";
import type { KekRing } from "@sigla/shared-kernel/server";

import { DELEGATION_SCOPES, type Delegation } from "../../domain/entities/delegation";
import {
  AGENT_AUTHORIZATION_MAX_TTL_MS,
  checkAgentAuthorization,
  DELEGATION_MAX_VALIDITY_MS,
  hlBotAgentName,
  REVOKE_MAX_VALIDITY_MS,
  REVOKE_REQUEST_TTL_MS,
  type AgentAuthorizationKind,
  type AttestedAgentAuthorization,
  type BotAgentAuthorization,
} from "../../domain/value-objects/agentAuthorization";
import type { Venue } from "../../domain/value-objects/venue";
import type { AttestationSigner } from "../../infrastructure/crypto/agentAuthorizationAttestation";
import {
  createOwnerDek,
  generateDelegateKey,
  rewrapOwnerDek,
  type WrappedOwnerDek,
} from "../../infrastructure/crypto/delegationKeyCustody";
import type { DelegationRepository } from "../../infrastructure/sqlite/repositories/DelegationRepository";

export interface DelegationKeysDeps {
  readonly repository: DelegationRepository;
  readonly ownerId: () => string;
  readonly network: ToolNetwork;
  readonly keks: () => Promise<KekRing>;
  readonly attestation: () => Promise<AttestationSigner>;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly generateKey?: () => `0x${string}`;
}

/**
 * 委托 key 与签发请求（SIGLA-1827 / 1829，ADR-0188 §2.3 / §2.4 步骤 1 / 2）：生成新委托 key（信封加密落库，明文即丢）、
 * 组 `BotAgentAuthorization` 请求并以 attestation key 签名。撤销请求顶替到丢弃地址——私钥生成即丢，没有任何人持有。
 * 只供 `DelegationService` 在所有者 DO 的互斥区内调用。
 */
export class DelegationKeys {
  private readonly deps: DelegationKeysDeps;

  constructor(deps: DelegationKeysDeps) {
    this.deps = deps;
  }

  /** 生成新委托 key + 签发激活 / 续签请求、建 requested 实体（调用方负责 rearm）。 */
  async issue(
    venue: Venue,
    master: string,
    kind: Exclude<AgentAuthorizationKind, "revoke">,
  ): Promise<{ readonly request: AttestedAgentAuthorization; readonly delegation: Delegation }> {
    const { repository, network } = this.deps;
    const ring = await this.deps.keks();
    const dek = await this.ownerDek(ring);
    const { address, sealed } = await generateDelegateKey(
      ring,
      dek,
      { ownerId: this.deps.ownerId(), venue, network },
      this.deps.generateKey,
    );
    const issuedAt = this.deps.now().getTime();
    const validUntil = issuedAt + DELEGATION_MAX_VALIDITY_MS;
    const attested = await this.attest({
      venue,
      network,
      master,
      agentAddress: address,
      kind,
      agentName: hlBotAgentName(validUntil),
      validUntil,
      issuedAt,
      expiresAt: issuedAt + AGENT_AUTHORIZATION_MAX_TTL_MS,
      requestId: this.deps.newId(),
    });
    const delegation = repository.create({
      venue,
      network,
      principal: master,
      delegateAddress: address,
      scope: DELEGATION_SCOPES[venue],
      validUntil,
      sealedKey: sealed,
      request: attested,
    });
    return { request: attested, delegation };
  }

  /**
   * 撤销请求：顶替到丢弃地址。请求寿命 5 min、丢弃授权 10 min（手机在窗口末尾签也给 HL 留 ≥ 5 min，ADR-0188 §2.3）。
   */
  revocation(target: Delegation): Promise<AttestedAgentAuthorization> {
    const issuedAt = this.deps.now().getTime();
    const validUntil = issuedAt + REVOKE_MAX_VALIDITY_MS;
    return this.attest({
      venue: target.venue,
      network: target.network,
      master: target.principal,
      agentAddress: privateKeyToAddress(generatePrivateKey()).toLowerCase(),
      kind: "revoke",
      agentName: hlBotAgentName(validUntil),
      validUntil,
      issuedAt,
      expiresAt: issuedAt + REVOKE_REQUEST_TTL_MS,
      requestId: this.deps.newId(),
    });
  }

  private async attest(request: BotAgentAuthorization): Promise<AttestedAgentAuthorization> {
    const violation = checkAgentAuthorization(request);
    if (violation !== null) throw new Error(`agent authorization violates ${violation}`);
    const signer = await this.deps.attestation();
    return { request, attestation: await signer.sign(request), attester: signer.address };
  }

  /** 所有者 DEK：没有就建；KEK 已轮换就惰性重包。 */
  private async ownerDek(ring: KekRing): Promise<WrappedOwnerDek> {
    const ownerId = this.deps.ownerId();
    const existing = this.deps.repository.getDek();
    if (existing === null) {
      const created = await createOwnerDek(ring, ownerId);
      this.deps.repository.saveDek(created);
      return created;
    }
    const rewrapped = await rewrapOwnerDek(ring, existing, ownerId);
    if (rewrapped === null) return existing;
    this.deps.repository.saveDek(rewrapped);
    return rewrapped;
  }
}
