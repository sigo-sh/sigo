import type {
  AccessPolicy,
  ApprovalStatus,
  DeviceLabel,
  DeviceProof,
  GrantRedemption,
  GrantRejection,
  PendingApproval,
  ProofPurpose,
  TrustedDevice,
  TicketRedemption,
  TicketRejection,
  TicketStatus,
  TrustedDevices,
} from "../contract.ts";
import { grantKeyId, verifyBootstrapGrant } from "../domain/bootstrap-grant.ts";
import { identifyDevice } from "../domain/device-proof.ts";
import { opensCommitment, verificationCode } from "../domain/verification-code.ts";
import {
  AccessStore,
  newToken,
  type RevocationCascade,
  type StoredDevice,
} from "../infrastructure/access-store.ts";
import { ServiceKeys, ServiceKeysUnavailable } from "../infrastructure/service-keys.ts";

const CHALLENGE_LIFETIME_MS = 60_000;
const MAX_PENDING_CHALLENGES = 2048;

interface Challenge {
  purpose: ProofPurpose;
  expiresAt: number;
  session: string | undefined;
  /** `grant` 用途：设备取挑战时交的承诺。 */
  commitment: string | undefined;
}

type SessionPurpose = Exclude<ProofPurpose, "grant" | "connect" | "ticket">;
type DeviceAdminPurpose = "devices" | "confirm" | "revoke" | "policy" | "approve" | "deny";

export function isSessionPurpose(purpose: ProofPurpose): purpose is SessionPurpose {
  return purpose !== "grant" && purpose !== "connect" && purpose !== "ticket";
}

/** 环境当前所链接的服务与账号（`herdbeat login` 写下）；没挂账号或已解除时为 undefined。 */
export interface LinkedAccount {
  service: string;
  accountId: string;
}

/** 「新设备已连接」：设备经账号代签的 grant 首次被信任。 */
export interface NewDevice {
  id: string;
  label: DeviceLabel | undefined;
}

export interface AccessOptions {
  environmentId: string;
  /** 环境公钥（raw P-256 base64url，与中继登记、设备 pin 的同一把），用来算核对码。 */
  environmentKey: string;
  /** 每次兑换时读取，账号解除后立即不再接受 grant。 */
  linkedAccount: () => LinkedAccount | undefined;
  /** 新设备首次经账号接入后调用（事务已提交），环境本机据此提示。 */
  onNewDevice?: (device: NewDevice) => void;
  /** 扫码的设备兑换了 AddDeviceTicket 后调用（事务已提交），桌面据此显示「已连接」。 */
  onTicketRedeemed?: () => void;
  /** 「新设备需批准」时新设备发来请求后调用（事务已提交），环境本机据此提示核对码。 */
  onApprovalRequest?: (request: PendingApproval) => void;
}

/** 兑换 grant 后：直接受信拿到会话，或进入批准（token 在批准前不可用）。 */
export type GrantOutcome =
  | { session: string }
  | { pending: { session: string; expiresAt: number } };

/** 本机按标识前缀找批准请求的结果。 */
export type LocalApprovalMatch = { request: PendingApproval } | "not_found" | "ambiguous";

/** 本机（持有状态目录的所有者）按设备标识前缀找设备的结果。 */
export type LocalDeviceMatch = { device: StoredDevice } | "not_found" | "ambiguous";

/** 本机按前缀找设备时至少要输入的十六进制位数。 */
export const MIN_DEVICE_PREFIX = 8;

export class Access {
  readonly #store: AccessStore;
  readonly #deviceChallenges = new Map<string, Challenge>();
  readonly #sessionChallenges = new Map<string, Challenge>();
  readonly #activeConnections = new Map<AbortController, { session: string; deviceId: string }>();
  readonly #options: AccessOptions | undefined;
  readonly #serviceKeys = new ServiceKeys();

  /** `cascades`：撤销设备时同事务删除的其他按设备登记的行（推送登记），见 `RevocationCascade`。 */
  constructor(
    directory: string,
    options?: AccessOptions,
    cascades: readonly RevocationCascade[] = [],
  ) {
    this.#store = new AccessStore(directory, cascades);
    this.#options = options;
  }

  /** 签发挑战。`grant` 用途必须带设备承诺（`challengeRequestSchema` 已在入口校验）。 */
  issueChallenge(purpose: ProofPurpose, session?: string, commitment?: string): string | undefined {
    if ((purpose === "grant") !== (commitment !== undefined)) return undefined;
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
      commitment,
    });
    return challenge;
  }

  /**
   * 兑换中继代签的 BootstrapGrant：先消费 grant 用途的挑战，再用所链接服务的 JWKS 验签，
   * 校验 typ、iss、sub、aud、cnf 与有效期，最后在一个事务里登记 jti，并按 AccessPolicy 信任设备建 AccessSession，
   * 或建 PendingApproval（核对码由环境公钥、设备公钥、这次 grant 挑战与设备揭示的承诺随机数派生）。
   * 设备钥或随机数对不上取挑战时交的承诺即拒绝：看到挑战后换值碰码的中间人走不到这里之后。
   */
  async redeemGrant(
    redemption: GrantRedemption,
    signal?: AbortSignal,
  ): Promise<GrantOutcome | GrantRejection> {
    const commitment = this.#deviceChallenges.get(redemption.challenge)?.commitment;
    const deviceId = this.#verify("grant", redemption);
    if (!commitment || !opensCommitment(commitment, redemption.key, redemption.nonce))
      return "invalid_grant";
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
    const code = verificationCode(
      this.#options.environmentKey,
      redemption.key,
      redemption.challenge,
      redemption.nonce,
    );
    const result = this.#store.redeemGrant(accepted, deviceId, redemption.device, code);
    if (result === "replayed") return "invalid_grant";
    if (result === "revoked") return "device_revoked";
    if (result.kind === "pending") {
      this.#options.onApprovalRequest?.(result.request);
      return { pending: { session: result.session, expiresAt: result.request.expiresAt } };
    }
    if (result.newDevice) this.#options.onNewDevice?.({ id: deviceId, label: redemption.device });
    return { session: result.session };
  }

  /** 环境本机签发 AddDeviceTicket（「添加手机」二维码）。 */
  issueTicket(): { ticket: string; expiresAt: number } {
    return this.#store.issueTicket();
  }

  /**
   * 兑换 AddDeviceTicket：先消费 `ticket` 用途的挑战，再在一个事务里消费 ticket、建受信设备与 AccessSession。
   * 扫码时所有者就在电脑前，所以等同已批准，不看 AccessPolicy、不走核对码。
   */
  redeemTicket(redemption: TicketRedemption): { session: string } | TicketRejection {
    const deviceId = this.#verify("ticket", redemption);
    if (!deviceId) return "invalid_ticket";
    const result = this.#store.redeemTicket(redemption.ticket, deviceId, redemption.device);
    if (result === "invalid") return "invalid_ticket";
    if (result === "revoked") return "device_revoked";
    this.#options?.onTicketRedeemed?.();
    return result;
  }

  ticketStatus(ticket: string): TicketStatus {
    return this.#store.ticketStatus(ticket);
  }

  cancelTicket(ticket: string): void {
    this.#store.cancelTicket(ticket);
  }

  /** 等待批准的设备凭 `/api/grant` 下发的 token 查询状态。 */
  approvalStatus(session: string): ApprovalStatus {
    return this.#store.approvalStatus(session);
  }

  policy(): AccessPolicy {
    return this.#store.policy();
  }

  /** 受信设备修改 AccessPolicy；没有有效会话或证明时拒绝（云端代签的凭据拿不到会话）。 */
  changePolicy(session: string, proof: DeviceProof, policy: AccessPolicy): boolean {
    if (!this.#authorizeSession("policy", session, proof)) return false;
    this.#store.setPolicy(policy);
    return true;
  }

  /** 本机（`herdbeat devices approval`）修改 AccessPolicy。 */
  setLocalPolicy(policy: AccessPolicy): void {
    this.#store.setPolicy(policy);
  }

  /** 受信设备核对码一致后批准，或拒绝。 */
  decideApproval(
    session: string,
    proof: DeviceProof,
    deviceId: string,
    decision: "approve" | "deny",
  ): "decided" | "invalid_proof" | "unknown_request" {
    if (!this.#authorizeSession(decision, session, proof)) return "invalid_proof";
    const decided =
      decision === "approve" ? this.#store.approve(deviceId) : this.#store.deny(deviceId);
    return decided ? "decided" : "unknown_request";
  }

  /** 尚未过期的批准请求。 */
  pendingApprovals(): PendingApproval[] {
    return this.#store.pendingApprovals();
  }

  /** 本机按标识前缀找尚未过期的批准请求，前缀至少 MIN_DEVICE_PREFIX 位。 */
  findLocalApproval(prefix: string): LocalApprovalMatch {
    const normalized = prefix.toLowerCase();
    if (!new RegExp(`^[0-9a-f]{${MIN_DEVICE_PREFIX},64}$`).test(normalized)) return "not_found";
    const matches = this.#store
      .pendingApprovals()
      .filter(({ deviceId }) => deviceId.startsWith(normalized));
    if (matches.length > 1) return "ambiguous";
    const [request] = matches;
    return request ? { request } : "not_found";
  }

  /** 本机批准：与受信设备批准同一事务语义。 */
  approveLocal(deviceId: string): boolean {
    return this.#store.approve(deviceId);
  }

  /** 本机拒绝：请求标为已拒绝，设备记入撤销表。 */
  denyLocal(deviceId: string): boolean {
    return this.#store.deny(deviceId);
  }

  connect(proof: DeviceProof): string | undefined {
    const device = this.#verify("connect", proof);
    return device && this.#store.createSession(device);
  }

  hasSession(session: string): boolean {
    return this.#store.sessionDevice(session) !== undefined;
  }

  authorizeSession(
    purpose: Exclude<SessionPurpose, DeviceAdminPurpose>,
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
    return {
      currentDeviceId,
      devices: this.listDevices(),
      policy: this.#store.policy(),
      approvals: this.#store.pendingApprovals(),
    };
  }

  /** 受信设备对「新设备已连接」选「是我」。 */
  confirmDevice(
    session: string,
    proof: DeviceProof,
    deviceId: string,
  ): "confirmed" | "invalid_proof" | "unknown_device" {
    if (!this.#authorizeSession("confirm", session, proof)) return "invalid_proof";
    return this.#store.confirmDevice(deviceId) ? "confirmed" : "unknown_device";
  }

  revokeDevice(
    session: string,
    proof: DeviceProof,
    deviceId: string,
  ): "revoked" | "invalid_proof" | "current_device" {
    const currentDeviceId = this.#authorizeSession("revoke", session, proof);
    if (!currentDeviceId) return "invalid_proof";
    if (currentDeviceId === deviceId) return "current_device";
    this.#revoke(deviceId);
    return "revoked";
  }

  /** 能访问这台电脑的设备。online 只反映本进程里打开着的连接（CLI 进程里恒为 false）。 */
  listDevices(): TrustedDevice[] {
    const online = new Set([...this.#activeConnections.values()].map(({ deviceId }) => deviceId));
    return this.#store
      .devices()
      .map((device) => Object.assign(device, { online: online.has(device.id) }));
  }

  /** 本机（`herdbeat devices`）按标识前缀找设备，前缀至少 MIN_DEVICE_PREFIX 位。 */
  findLocalDevice(prefix: string): LocalDeviceMatch {
    const normalized = prefix.toLowerCase();
    if (!new RegExp(`^[0-9a-f]{${MIN_DEVICE_PREFIX},64}$`).test(normalized)) return "not_found";
    const matches = this.#store.devices().filter(({ id }) => id.startsWith(normalized));
    if (matches.length > 1) return "ambiguous";
    const [device] = matches;
    return device ? { device } : "not_found";
  }

  /** 本机「是我」。 */
  confirmLocalDevice(deviceId: string): boolean {
    return this.#store.confirmDevice(deviceId);
  }

  /**
   * 本机撤销：同事务删会话、设备与推送登记。另一个进程（守护进程）里打开着的流在下一次会话检查时断开。
   */
  revokeLocalDevice(deviceId: string): boolean {
    return this.#revoke(deviceId);
  }

  /** 本机撤销或拒绝过的设备（账号代签不能让它们再接入）。 */
  revokedDevices(): { id: string; revokedAt: number }[] {
    return this.#store.revokedDevices();
  }

  /** 本机按标识前缀找撤销过的设备，前缀至少 MIN_DEVICE_PREFIX 位。 */
  findRevokedDevice(prefix: string): { id: string } | "not_found" | "ambiguous" {
    const normalized = prefix.toLowerCase();
    if (!new RegExp(`^[0-9a-f]{${MIN_DEVICE_PREFIX},64}$`).test(normalized)) return "not_found";
    const matches = this.#store.revokedDevices().filter(({ id }) => id.startsWith(normalized));
    if (matches.length > 1) return "ambiguous";
    const [device] = matches;
    return device ? { id: device.id } : "not_found";
  }

  /** 本机解除撤销：设备之后可以再经账号接入，仍受 AccessPolicy 约束。 */
  restoreLocalDevice(deviceId: string): boolean {
    return this.#store.restoreDevice(deviceId);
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

  #revoke(deviceId: string): boolean {
    const removed = this.#store.revokeDevice(deviceId);
    for (const [connection, active] of this.#activeConnections) {
      if (active.deviceId === deviceId) connection.abort();
    }
    return removed;
  }

  #authorizeSession(
    purpose: SessionPurpose,
    session: string,
    proof: DeviceProof,
  ): string | undefined {
    const deviceId = this.#store.sessionDevice(session);
    if (!deviceId || this.#verify(purpose, proof, session) !== deviceId) return undefined;
    this.#store.touchDevice(deviceId);
    return deviceId;
  }

  #challengePool(purpose: ProofPurpose): Map<string, Challenge> {
    return isSessionPurpose(purpose) ? this.#sessionChallenges : this.#deviceChallenges;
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
