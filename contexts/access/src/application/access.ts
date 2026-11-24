import type {
  DeviceProof,
  GrantRedemption,
  GrantRejection,
  ProofPurpose,
  TrustedDevices,
} from "../contract.ts";
import { grantKeyId, verifyBootstrapGrant } from "../domain/bootstrap-grant.ts";
import { identifyDevice } from "../domain/device-proof.ts";
import { AccessStore, newToken } from "../infrastructure/access-store.ts";
import { ServiceKeys, ServiceKeysUnavailable } from "../infrastructure/service-keys.ts";

const CHALLENGE_LIFETIME_MS = 60_000;
const MAX_PENDING_CHALLENGES = 2048;

interface Challenge {
  purpose: ProofPurpose;
  expiresAt: number;
  session: string | undefined;
}

type SessionPurpose = Exclude<ProofPurpose, "pair" | "grant" | "connect">;

export function isSessionPurpose(purpose: ProofPurpose): purpose is SessionPurpose {
  return purpose !== "pair" && purpose !== "grant" && purpose !== "connect";
}

/** 环境当前所链接的服务与账号（`herdbeat login` 写下）；没挂账号或已解除时为 undefined。 */
export interface LinkedAccount {
  service: string;
  accountId: string;
}

export interface AccessOptions {
  environmentId: string;
  /** 每次兑换时读取，账号解除后立即不再接受 grant。 */
  linkedAccount: () => LinkedAccount | undefined;
}

export class Access {
  readonly #store: AccessStore;
  readonly #pairingChallenges = new Map<string, Challenge>();
  readonly #sessionChallenges = new Map<string, Challenge>();
  readonly #activeConnections = new Map<AbortController, { session: string; deviceId: string }>();
  readonly #options: AccessOptions | undefined;
  readonly #serviceKeys = new ServiceKeys();

  constructor(directory: string, options?: AccessOptions) {
    this.#store = new AccessStore(directory);
    this.#options = options;
  }

  createInvitation(): string {
    return this.#store.createInvitation();
  }

  issueChallenge(purpose: ProofPurpose, session?: string): string | undefined {
    if (isSessionPurpose(purpose) && (!session || !this.hasSession(session))) return undefined;
    const pool = this.#challengePool(purpose);
    const now = Date.now();
    for (const [token, challenge] of pool) {
      if (challenge.expiresAt > now) break;
      pool.delete(token);
    }
    if (pool.size >= MAX_PENDING_CHALLENGES) return undefined;
    const challenge = newToken();
    pool.set(challenge, {
      purpose,
      expiresAt: now + CHALLENGE_LIFETIME_MS,
      session,
    });
    return challenge;
  }

  pair(invitation: string, proof: DeviceProof): string | undefined {
    const device = this.#verify("pair", proof);
    return device && this.#store.redeem(invitation, device);
  }

  /**
   * 兑换中继代签的 BootstrapGrant（默认信任模式）：先消费 grant 用途的挑战，再用所链接服务的 JWKS 验签，
   * 校验 typ、iss、sub、aud、cnf 与有效期，最后在一个事务里登记 jti、信任设备并建 AccessSession。
   */
  async redeemGrant(
    redemption: GrantRedemption,
    signal?: AbortSignal,
  ): Promise<{ session: string } | GrantRejection> {
    const deviceId = this.#verify("grant", redemption);
    const linked = this.#options?.linkedAccount();
    const kid = grantKeyId(redemption.grant);
    if (!deviceId || !this.#options || !linked || !kid) return "invalid_grant";
    let key;
    try {
      key = await this.#serviceKeys.find(linked.service, kid, signal);
    } catch (error) {
      if (error instanceof ServiceKeysUnavailable) return "service_unavailable";
      throw error;
    }
    if (!key) return "invalid_grant";
    const accepted = verifyBootstrapGrant(redemption.grant, key, redemption.key, {
      issuer: linked.service,
      accountId: linked.accountId,
      environmentId: this.#options.environmentId,
      now: Math.floor(Date.now() / 1000),
    });
    if (!accepted) return "invalid_grant";
    const result = this.#store.redeemGrant(accepted, deviceId);
    if (result === "replayed") return "invalid_grant";
    if (result === "revoked") return "device_revoked";
    return result;
  }

  connect(proof: DeviceProof): string | undefined {
    const device = this.#verify("connect", proof);
    return device && this.#store.createSession(device);
  }

  hasSession(session: string): boolean {
    return this.#store.sessionDevice(session) !== undefined;
  }

  authorizeSession(
    purpose: Exclude<SessionPurpose, "devices" | "revoke">,
    session: string,
    proof: DeviceProof,
  ): boolean {
    return this.#authorizeSession(purpose, session, proof) !== undefined;
  }

  authorizeNotificationDevice(
    purpose: "inbox" | "push-register",
    accessSession: string,
    proof: DeviceProof,
  ): string | undefined {
    return this.#authorizeSession(purpose, accessSession, proof);
  }

  trustedDeviceIds(): string[] {
    return this.#store.trustedDeviceIds();
  }

  trustedDevices(session: string, proof: DeviceProof): TrustedDevices | undefined {
    const currentDeviceId = this.#authorizeSession("devices", session, proof);
    if (!currentDeviceId) return undefined;
    return { currentDeviceId, deviceIds: this.#store.trustedDeviceIds() };
  }

  revokeDevice(
    session: string,
    proof: DeviceProof,
    deviceId: string,
  ): "revoked" | "invalid_proof" | "current_device" {
    const currentDeviceId = this.#authorizeSession("revoke", session, proof);
    if (!currentDeviceId) return "invalid_proof";
    if (currentDeviceId === deviceId) return "current_device";
    this.#store.revokeDevice(deviceId);
    for (const [connection, active] of this.#activeConnections) {
      if (active.deviceId === deviceId) connection.abort();
    }
    return "revoked";
  }

  watchAccessSession(session: string, connection: AbortController): () => void {
    const deviceId = this.#store.sessionDevice(session);
    if (deviceId) this.#activeConnections.set(connection, { session, deviceId });
    else connection.abort();
    return () => this.#activeConnections.delete(connection);
  }

  disconnect(session: string): void {
    this.#store.disconnect(session);
    for (const [connection, active] of this.#activeConnections) {
      if (active.session === session) connection.abort();
    }
  }

  close(): void {
    this.#store.close();
  }

  #authorizeSession(
    purpose: SessionPurpose,
    session: string,
    proof: DeviceProof,
  ): string | undefined {
    const deviceId = this.#store.sessionDevice(session);
    if (deviceId && this.#verify(purpose, proof, session) === deviceId) return deviceId;
    return undefined;
  }

  #challengePool(purpose: ProofPurpose): Map<string, Challenge> {
    return isSessionPurpose(purpose) ? this.#sessionChallenges : this.#pairingChallenges;
  }

  #verify(purpose: ProofPurpose, proof: DeviceProof, session?: string): string | undefined {
    const pool = this.#challengePool(purpose);
    const challenge = pool.get(proof.challenge);
    if (!challenge || challenge.purpose !== purpose || challenge.session !== session)
      return undefined;
    pool.delete(proof.challenge);
    if (challenge.expiresAt <= Date.now()) return undefined;
    return identifyDevice(purpose, proof);
  }
}
