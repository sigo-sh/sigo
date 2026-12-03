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
import type { RevocationCascade } from "../infrastructure/access-database.ts";
import { AccessStore, type StoredDevice } from "../infrastructure/access-store.ts";
import { ServiceKeys, ServiceKeysUnavailable } from "../infrastructure/service-keys.ts";
import { Challenges } from "./challenges.ts";
import { matchDevicePrefix } from "./device-prefix.ts";

export { MIN_DEVICE_PREFIX } from "./device-prefix.ts";

type SessionPurpose = Exclude<ProofPurpose, "grant" | "connect" | "ticket">;
type DeviceAdminPurpose = "devices" | "confirm" | "revoke" | "policy" | "approve" | "deny";

export function isSessionPurpose(purpose: ProofPurpose): purpose is SessionPurpose {
  return purpose !== "grant" && purpose !== "connect" && purpose !== "ticket";
}

/** 环境当前所链接的服务与账号（`sigo login` 写下）；没挂账号或已解除时为 undefined。 */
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
  /** 设备被撤销后调用（事务已提交，推送登记已级联删除），推送据此同步网关登记。 */
  onDeviceRevoked?: (deviceId: string) => void;
}

/** 兑换 grant 后：直接受信拿到会话，或进入批准（token 在批准前不可用）。 */
export type GrantOutcome =
  | { session: string }
  | { pending: { session: string; expiresAt: number } };

/** 本机按标识前缀找批准请求的结果。 */
export type LocalApprovalMatch = { request: PendingApproval } | "not_found" | "ambiguous";

/** 本机（持有状态目录的所有者）按设备标识前缀找设备的结果。 */
export type LocalDeviceMatch = { device: StoredDevice } | "not_found" | "ambiguous";

export class Access {
  readonly #store: AccessStore;
  readonly #challenges = new Challenges(isSessionPurpose);
  readonly #activeConnections = new Map<AbortController, { session: string; deviceId: string }>();
  /** 有连接在盯时监听库文件：别的进程撤销、退出登录也当场中止（`#recheck`）。 */
  #unwatchStore: (() => void) | undefined;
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
    return this.#challenges.issue(purpose, session, commitment);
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
    const challenge = this.#challenges.consume("grant", redemption.challenge);
    const deviceId = challenge && identifyDevice("grant", redemption);
    if (
      !challenge?.commitment ||
      !opensCommitment(challenge.commitment, redemption.key, redemption.nonce)
    )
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
    return this.#store.tickets.issue();
  }

  /**
   * 兑换 AddDeviceTicket：先消费 `ticket` 用途的挑战，再在一个事务里消费 ticket、建受信设备与 AccessSession。
   * 扫码时所有者就在电脑前，所以等同已批准，不看 AccessPolicy、不走核对码。
   */
  redeemTicket(redemption: TicketRedemption): { session: string } | TicketRejection {
    const deviceId = this.#verify("ticket", redemption);
    if (!deviceId) return "invalid_ticket";
    const result = this.#store.tickets.redeem(redemption.ticket, deviceId, redemption.device);
    if (result === "invalid") return "invalid_ticket";
    if (result === "revoked") return "device_revoked";
    this.#options?.onTicketRedeemed?.();
    return result;
  }

  ticketStatus(ticket: string): TicketStatus {
    return this.#store.tickets.status(ticket);
  }

  cancelTicket(ticket: string): void {
    this.#store.tickets.cancel(ticket);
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

  /** 本机（`sigo devices approval`）修改 AccessPolicy。 */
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
    const found = matchDevicePrefix(this.#store.pendingApprovals(), prefix, (r) => r.deviceId);
    return typeof found === "string" ? found : { request: found.match };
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

  /**
   * 这条访问会话能否接管终端：受信设备的有效会话即可。新建终端和接管共用这一个判定（ADR-0008），
   * 以后收紧接管时新建一起收紧。
   */
  mayControlTerminals(session: string): boolean {
    return this.hasSession(session);
  }

  /** AccessSession 所属受信设备的显示名（未命名为 null）；会话无效时为 undefined。 */
  sessionDeviceName(session: string): string | null | undefined {
    const deviceId = this.#store.sessionDevice(session);
    if (!deviceId) return undefined;
    return this.#store.devices().find(({ id }) => id === deviceId)?.name ?? null;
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

  /** 本机（`sigo devices`）按标识前缀找设备，前缀至少 MIN_DEVICE_PREFIX 位。 */
  findLocalDevice(prefix: string): LocalDeviceMatch {
    const found = matchDevicePrefix(this.#store.devices(), prefix, (device) => device.id);
    return typeof found === "string" ? found : { device: found.match };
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
    const found = matchDevicePrefix(this.#store.revokedDevices(), prefix, (device) => device.id);
    return typeof found === "string" ? found : { id: found.match.id };
  }

  /** 本机解除撤销：设备之后可以再经账号接入，仍受 AccessPolicy 约束。 */
  restoreLocalDevice(deviceId: string): boolean {
    return this.#store.restoreDevice(deviceId);
  }

  /**
   * 盯住一条会话上的连接：撤销设备、退出登录时立即中止，会话到期的那一刻也中止（定时，不靠调用方轮询）。
   * 会话此刻已无效时当场中止。
   */
  watchAccessSession(session: string, connection: AbortController): () => void {
    const deviceId = this.#store.sessionDevice(session);
    const expiresAt = this.#store.sessionExpiresAt(session);
    if (!deviceId || expiresAt === undefined) {
      connection.abort();
      return () => undefined;
    }
    this.#activeConnections.set(connection, { session, deviceId });
    this.#unwatchStore ??= this.#store.watchChanges(() => this.#recheck());
    const expiry = setTimeout(() => connection.abort(), Math.max(0, expiresAt - Date.now()));
    return () => {
      clearTimeout(expiry);
      this.#activeConnections.delete(connection);
      if (this.#activeConnections.size) return;
      this.#unwatchStore?.();
      this.#unwatchStore = undefined;
    };
  }

  /** 库被改过（可能是别的进程）：会话已不在的连接当场中止。 */
  #recheck() {
    for (const [connection, active] of this.#activeConnections)
      if (this.#store.sessionDevice(active.session) !== active.deviceId) connection.abort();
  }

  disconnect(session: string): void {
    this.#store.disconnect(session);
    for (const [connection, active] of this.#activeConnections) {
      if (active.session === session) connection.abort();
    }
  }

  close(): void {
    this.#unwatchStore?.();
    this.#unwatchStore = undefined;
    this.#store.close();
  }

  #revoke(deviceId: string): boolean {
    const removed = this.#store.revokeDevice(deviceId);
    for (const [connection, active] of this.#activeConnections) {
      if (active.deviceId === deviceId) connection.abort();
    }
    if (removed) this.#options?.onDeviceRevoked?.(deviceId);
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

  #verify(purpose: ProofPurpose, proof: DeviceProof, session?: string): string | undefined {
    return this.#challenges.consume(purpose, proof.challenge, session)
      ? identifyDevice(purpose, proof)
      : undefined;
  }
}
