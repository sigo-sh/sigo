import {
  DESKTOP_NODE_ENROLLMENT_TTL_MS,
  desktopNodeEnabled,
  uniqueDesktopNodeName,
  type DesktopNode,
} from "../../domain/entities/desktopNode";
import {
  DESKTOP_APPROVER_PAIRING_TTL_MS,
  desktopApproverName,
} from "../../domain/value-objects/desktop/desktopApproval";
import {
  desktopMirrorAuditEvents,
  desktopPendingIncidentAuditEvents,
  desktopTelemetryAuditEvents,
  desktopTelemetryMetricsOf,
  type DesktopAuditEvent,
  type DesktopTelemetryMetricPoint,
} from "../../domain/value-objects/desktop/desktopAudit";
import {
  appVersionAllowed,
  type DesktopConfig,
} from "../../domain/value-objects/desktop/desktopConfig";
import {
  decodeDesktopNodeUpFrame,
  DESKTOP_NODE_CLOSE,
  DESKTOP_NODE_TICKET_SKEW_MS,
  desktopNodeTicketMessage,
  encodeDesktopNodeFrame,
  type DesktopNodeDownFrame,
  type DesktopNodeMirror,
  type DesktopNodeUpFrame,
} from "../../domain/value-objects/desktop/desktopNodeProtocol";
import type {
  DesktopNodesView,
  DesktopNodeView,
} from "../../domain/value-objects/desktop/desktopNodeSettingsProtocol";
import {
  desktopApproverIdOf,
  isDesktopApproverPublicKey,
} from "../../infrastructure/crypto/desktopApprovalCrypto";
import {
  isDesktopNodePublicKey,
  verifyDesktopNodeSignature,
} from "../../infrastructure/crypto/desktopNodeSeal";
import type {
  DesktopApproverPairingStatus,
  DesktopApproverRepository,
} from "../../infrastructure/sqlite/repositories/desktop/DesktopApproverRepository";
import type { DesktopNodeRepository } from "../../infrastructure/sqlite/repositories/desktop/DesktopNodeRepository";

/** 一次性 WS ticket 寿命（同聊天连接，SIGLA-1617）。 */
export const DESKTOP_NODE_TICKET_TTL_MS = 60_000;
/** 父会话批量巡检间隔（ADR-0262 §4）：执行端连接的断连时限 ≤ 5 分钟。 */
export const DESKTOP_NODE_SWEEP_INTERVAL_SEC = 300;

/** 节点被移除的原因（审计 `desktop_node_removed.reason` 同值，ADR-0271）。 */
export type DesktopNodeRemovalReason = "owner" | "session_ended";

/** 远程关信任的送达结论：只在线上能送到（本机 main 是权威，离线没法改）。 */
export type RevokeTrustResult = "sent" | "node_not_found" | "desktop_offline";

/** 改名结论：所有者内唯一（重名自动加序号），节点不存在 / 已移除 → `node_not_found`。 */
export type RenameDesktopNodeResult =
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly error: "node_not_found" };

/** 扫码钉住的转发结论（规格 §4.4 第 2 步）。 */
export type PairApproverResult =
  | { readonly ok: true; readonly pairingId: string; readonly approverId: string }
  | {
      readonly ok: false;
      readonly error: "phone_required" | "invalid_key" | "node_not_found" | "desktop_offline";
    };

/** 删审批手机（收紧，任一端可发）：电脑离线时记欠删，镜像到了再补发；视图当场不再显示它。 */
export type RemoveApproverResult = "removed" | "node_not_found" | "approver_not_found";

/**
 * 手机结果页轮询的扫码状态：`pending` 等电脑上的结论；转发后超过二维码有效期 + 余量还没结论 → `expired`
 * （电脑在确认窗前断线等）。
 */
export const DESKTOP_APPROVER_PAIRING_STALE_MS = DESKTOP_APPROVER_PAIRING_TTL_MS + 60_000;

/** 父会话复验结论：有效 / 已结束 / server 不可达（不当成结束）。 */
type SessionVerdict = "valid" | "ended" | "unavailable";

/** DO 侧的节点连接端口（apps/bot 用 Hibernation WebSocket 实现；`FakeDesktopNode` 在另一端）。 */
export interface DesktopNodeConnections {
  /** 某节点当前在连、且心跳没过期。 */
  online(nodeId: string): boolean;
  /** 关掉某节点的全部连接。回 true = 确有连接被关（关闭码送达在途）。 */
  close(nodeId: string, code: number, reason: string): boolean;
  /** 新连接顶旧连接：只关比 `connectionId` 更早建立的那些，并发握手也只剩最新的一条。 */
  closeOlder(nodeId: string, connectionId: string, code: number, reason: string): void;
  /** 发一帧给某节点；没有连接 → false。 */
  send(nodeId: string, text: string): boolean;
  /** 全部在连的节点连接（巡检用）。 */
  connected(): readonly { readonly nodeId: string; readonly appVersion: string | null }[];
}

export interface DesktopNodeServiceDeps {
  readonly nodes: DesktopNodeRepository;
  readonly approvers: DesktopApproverRepository;
  readonly connections: DesktopNodeConnections;
  readonly config: () => Promise<DesktopConfig>;
  /** 复验父会话：有效 true / 已失效 false；server 不可达时抛错（不当成失效）。 */
  readonly verifySession: (sessionId: string) => Promise<boolean>;
  readonly now: () => Date;
  /** 动作执行帧（下发结果 / 确认状态 / 断线补交）交给执行账本那层；不关心返回。 */
  readonly onActionFrame?: (nodeId: string, frame: DesktopNodeUpFrame, nodeName: string) => void;
  /** 节点被移除（含父会话结束）：在途动作落 `unresolved`。 */
  readonly onRemoved?: (nodeId: string, name: string) => void;
  /** 远程关开关 / 运维急停：这台电脑的后台命令被整组回收，DO 先记终态（SIGLA-2256）。 */
  readonly onBackgroundKilled?: (
    nodeId: string,
    reason: "disabled" | "desktop_unavailable",
  ) => void;
  /** 这台电脑的后台命令镜像（在跑与 24 h 内结束的，SIGLA-2256）；不给 = 空列表。 */
  readonly commands?: (nodeId: string) => DesktopNodeView["commands"];
  /**
   * 所有者级审计（ADR-0271 §2，SIGLA-2260）：`bot_id` 为空、删 bot 保留；detail 只放镜像本来就有的显示名，不放路径 / URL /
   * 命令 / hash。不给 = 不写（纯单测 / 旧装配）。
   */
  readonly audit?: (event: DesktopAuditEvent) => void;
  /** 零内容遥测的运营指标（ADR-0271 §6）：字段白名单之外的一概不进来。 */
  readonly telemetry?: (points: {
    readonly appVersion: string;
    readonly osVersion: string;
    readonly signals: readonly DesktopTelemetryMetricPoint[];
  }) => void;
  /**
   * 这台电脑的最近活动（详情页「最近活动」，规格 §10.1）：从所有者级审计按 `nodeId` 取回后 6 个 stage 的行，新的在前。
   * 不给 = 空列表。
   */
  readonly activity?: (nodeId: string) => DesktopNodeView["activity"];
}

export type EnrollResult =
  | {
      readonly ok: true;
      readonly nodeId: string;
      readonly name: string;
      readonly code: string;
      readonly expiresAt: string;
    }
  | {
      readonly ok: false;
      readonly error: "client_not_desktop" | "desktop_unavailable" | "node_limit";
    };

export interface TicketRequest {
  readonly nodeId: string;
  readonly ts: number;
  readonly nonce: string;
  readonly signature: string;
  readonly appVersion: string;
}

export type TicketResult =
  | { readonly ok: true; readonly ticket: string }
  | {
      readonly ok: false;
      readonly error:
        | "unauthorized"
        | "node_removed"
        | "app_outdated"
        | "desktop_unavailable"
        | "session_unavailable";
    };

export type DispatchResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly error:
        "node_removed" | "desktop_offline" | "desktop_unavailable" | "session_unavailable";
    };

/**
 * 桌面节点的接入、通道与撤销（SIGLA-2245，ADR-0262，规格 §2）：
 * - 接入：`client = desktop` 会话 → `enrolling` 行 + 60 s 一次性接入码 → 执行器带公钥认领转 `active`；
 * - 通道：节点签 `{ nodeId, ts, nonce }`（±60 s、nonce 一次）换一次性 ticket，换之前复验父会话；同 `nodeId` 新连接顶旧连接；
 * - 收紧：移除（`4005`）、远程关（`4006`，离线时下次握手先执行）、急停（`4003`）、旧版（`426` / `4008`）；
 * - 父会话结束 = 移除节点：换 ticket 时、每次下发前、每 5 分钟批量巡检各复验一次；不进聊天连接的 15 s 租约、不写 D1。
 */
export class DesktopNodeService {
  private readonly deps: DesktopNodeServiceDeps;
  /** 刚下发过远程关信任、还没等到镜像的节点（`desktop_trust_changed` 据此记「哪端关」）。 */
  private readonly trustOffRequested = new Set<string>();

  constructor(deps: DesktopNodeServiceDeps) {
    this.deps = deps;
  }

  async enroll(input: {
    readonly client: string;
    readonly sessionId: string;
    readonly name: string;
  }): Promise<EnrollResult> {
    if (input.client !== "desktop") return { ok: false, error: "client_not_desktop" };
    const config = await this.deps.config();
    if (!config.enabled) return { ok: false, error: "desktop_unavailable" };
    this.deps.nodes.deleteExpired();
    const existing = this.deps.nodes.list();
    if (existing.length >= config.maxNodesPerOwner) return { ok: false, error: "node_limit" };
    const name = uniqueDesktopNodeName(
      input.name,
      existing.map((node) => node.name),
    );
    const enrolled = await this.deps.nodes.enroll({
      name,
      parentSessionId: input.sessionId,
      ttlMs: DESKTOP_NODE_ENROLLMENT_TTL_MS,
    });
    return { ok: true, name, ...enrolled };
  }

  /** 认领：急停中 / 接入码过期 / 重用 / 公钥形状不对 → null。接入完成写所有者级审计（ADR-0271 §2）。 */
  async claim(code: string, publicKey: string): Promise<DesktopNode | null> {
    if (!(await this.deps.config()).enabled) return null;
    if (!(await isDesktopNodePublicKey(publicKey))) return null;
    const node = await this.deps.nodes.claim(code, publicKey);
    if (node !== null)
      this.deps.audit?.({
        stage: "desktop_node_enrolled",
        // 接入只认 `client = desktop` 的会话（`enroll` 已挡），这一栏恒为 desktop。
        detail: { nodeId: node.nodeId, name: node.name, client: "desktop" },
      });
    return node;
  }

  async issueTicket(request: TicketRequest): Promise<TicketResult> {
    const config = await this.deps.config();
    if (!config.enabled) return { ok: false, error: "desktop_unavailable" };
    const node = this.deps.nodes.get(request.nodeId);
    if (node === null || node.status !== "active" || node.publicKey === null)
      return { ok: false, error: "unauthorized" };
    if (Math.abs(this.deps.now().getTime() - request.ts) > DESKTOP_NODE_TICKET_SKEW_MS)
      return { ok: false, error: "unauthorized" };
    const signed = await verifyDesktopNodeSignature(
      node.publicKey,
      desktopNodeTicketMessage(request),
      request.signature,
    );
    // 验签在前、记 nonce 在后：没有私钥的人烧不掉合法 nonce。
    if (!signed) return { ok: false, error: "unauthorized" };
    if (!this.deps.nodes.useNonce(node.nodeId, request.nonce, 2 * DESKTOP_NODE_TICKET_SKEW_MS))
      return { ok: false, error: "unauthorized" };
    if (!appVersionAllowed(config.minAppVersion, request.appVersion))
      return { ok: false, error: "app_outdated" };
    const session = await this.sessionOf(node);
    if (session === "unavailable") return { ok: false, error: "session_unavailable" };
    if (session === "ended") {
      this.remove(node.nodeId, "session_ended");
      return { ok: false, error: "node_removed" };
    }
    this.deps.nodes.setAppVersion(node.nodeId, request.appVersion);
    return {
      ok: true,
      ticket: await this.deps.nodes.issueTicket(node.nodeId, DESKTOP_NODE_TICKET_TTL_MS),
    };
  }

  /** WS 升级前：ticket 一次性、绑定的节点必须等于 `?node=` 且仍是 `active`。 */
  async admit(nodeId: string, ticket: string): Promise<boolean> {
    const bound = await this.deps.nodes.consumeTicket(ticket);
    return bound === nodeId && this.deps.nodes.get(nodeId)?.status === "active";
  }

  /**
   * 连上之后的握手：有待送达的远程关 → `4006` 并清标记（离线时的远程关在这里先生效，送达后本机重新打开即可连上）；
   * 急停 → `4003`；否则顶掉同节点更早的连接。
   * 回 true = 留下这条连接。
   */
  async connected(nodeId: string, connectionId: string): Promise<boolean> {
    const node = this.deps.nodes.get(nodeId);
    if (node === null || node.status !== "active") {
      this.deps.connections.close(nodeId, DESKTOP_NODE_CLOSE.nodeRemoved, "NODE_REMOVED");
      return false;
    }
    if (node.disabledRemotely) {
      this.deps.connections.close(nodeId, DESKTOP_NODE_CLOSE.nodeDisabled, "NODE_DISABLED");
      this.deps.nodes.remoteDisableDelivered(nodeId);
      return false;
    }
    if (!(await this.deps.config()).enabled) {
      this.stopBackground(nodeId, "desktop_unavailable");
      this.deps.onBackgroundKilled?.(nodeId, "desktop_unavailable");
      this.deps.connections.close(nodeId, DESKTOP_NODE_CLOSE.accessRevoked, "DESKTOP_UNAVAILABLE");
      return false;
    }
    this.deps.connections.closeOlder(
      nodeId,
      connectionId,
      DESKTOP_NODE_CLOSE.nodeReplaced,
      "NODE_REPLACED",
    );
    this.deps.nodes.touch(nodeId);
    return true;
  }

  /** 节点来帧：未知帧拒收（不处理、只记一笔）；镜像落行；动作执行帧交给账本那层（下发 / 确认 / 后台命令 / 遥测）。 */
  frame(nodeId: string, text: string): "accepted" | "rejected" {
    const frame = decodeDesktopNodeUpFrame(text);
    if (frame === null) return "rejected";
    this.deps.nodes.touch(nodeId);
    const node = this.deps.nodes.get(nodeId);
    const name = node?.name ?? "";
    if (frame.type === "hello") {
      this.applyMirror(nodeId, node, frame.mirror);
      this.deps.nodes.setAppVersion(nodeId, frame.appVersion);
      void this.enforceShellDisabled([nodeId]);
    } else if (frame.type === "mirror") {
      this.applyMirror(nodeId, node, frame.mirror);
      return "accepted";
    } else if (frame.type === "telemetry") {
      this.deps.telemetry?.({
        appVersion: frame.appVersion,
        osVersion: frame.osVersion,
        signals: desktopTelemetryMetricsOf(frame),
      });
      for (const event of desktopTelemetryAuditEvents({
        nodeId,
        appVersion: frame.appVersion,
        signals: frame.signals,
      }))
        this.deps.audit?.(event);
      return "accepted";
    } else if (frame.type === "pending_incidents") {
      // 「待上报」事故（main 产生、执行器补报，ADR-0273 §5）：同样落审计、同样进事故计数。
      const appVersion = node?.appVersion ?? "";
      for (const event of desktopPendingIncidentAuditEvents({
        nodeId,
        appVersion,
        incidents: frame.incidents,
      }))
        this.deps.audit?.(event);
      this.deps.telemetry?.({
        appVersion,
        osVersion: "unknown",
        signals: frame.incidents.map((incident) => ({
          category: "incident",
          code: incident.code,
          reason: "",
          capability: "",
          errorCode: "",
          confirmation: "",
          count: 1,
        })),
      });
      return "accepted";
    } else if (frame.type === "approver_pair_result") {
      const bound = this.deps.approvers.settlePairing(nodeId, frame.pairingId, frame.outcome);
      // 重钉先前删过的手机：欠删作废，否则下一次镜像又会把它删掉。
      if (bound !== null) this.deps.approvers.clearRemoval(nodeId, bound.approverId);
      return "accepted";
    }
    this.deps.onActionFrame?.(nodeId, frame, name);
    return "accepted";
  }

  /** 镜像落行 + 由差异推出审计（信任变化 / 新增审批手机），再对账欠删。 */
  private applyMirror(nodeId: string, node: DesktopNode | null, mirror: DesktopNodeMirror): void {
    this.deps.nodes.setMirror(nodeId, mirror);
    const events = desktopMirrorAuditEvents({
      previous: node?.mirror ?? null,
      next: mirror,
      nodeId,
      name: node?.name ?? "",
      trustOffByRemote: this.trustOffRequested.has(nodeId),
    });
    if (mirror.trusted) this.trustOffRequested.delete(nodeId);
    for (const event of events) this.deps.audit?.(event);
    this.reconcileApprovers(nodeId, mirror);
  }

  closed(nodeId: string): void {
    this.deps.nodes.touch(nodeId);
  }

  /**
   * 改名（三端可发，规格 §2 / §10.1，ADR-0261 §4）：所有者内唯一——与接入时同一套规则，重名自动加 `(2)` / `(3)`；
   * 只改 DO 的节点行，卡头与工具提示随新名（`executionTarget.name` 在每次调用时现取）。
   */
  rename(nodeId: string, requested: string): RenameDesktopNodeResult {
    const node = this.deps.nodes.get(nodeId);
    if (node === null || node.status !== "active") return { ok: false, error: "node_not_found" };
    const name = uniqueDesktopNodeName(
      requested,
      this.deps.nodes
        .list()
        .filter((item) => item.nodeId !== nodeId)
        .map((item) => item.name),
    );
    return this.deps.nodes.rename(nodeId, name)
      ? { ok: true, name }
      : { ok: false, error: "node_not_found" };
  }

  /**
   * 移除（任一端可发）：置 revoked → `4005` 断开 → 删行；写所有者级审计 `desktop_node_removed`（`bot_id` 为空，删 bot 保留）。
   * `client` = 发起的一端（`session_ended` 时为空——父会话结束没有用户动作）。
   */
  remove(nodeId: string, reason: DesktopNodeRemovalReason, client?: string): boolean {
    const node = this.deps.nodes.get(nodeId);
    const name = node?.name ?? "";
    if (!this.deps.nodes.markRevoked(nodeId)) return false;
    this.trustOffRequested.delete(nodeId);
    this.deps.connections.close(nodeId, DESKTOP_NODE_CLOSE.nodeRemoved, "NODE_REMOVED");
    this.deps.nodes.delete(nodeId);
    this.deps.approvers.forgetNode(nodeId);
    this.deps.audit?.({
      stage: "desktop_node_removed",
      detail: { nodeId, name, reason, ...(client === undefined ? {} : { client }) },
    });
    this.deps.onRemoved?.(nodeId, name);
    console.warn(JSON.stringify({ event: "desktop_node_removed", reason }));
    return true;
  }

  /** 远程关开关（任一端可发，远程打不开）；写所有者级审计 `desktop_node_disabled`。 */
  disableRemotely(nodeId: string, client?: string): boolean {
    // 镜像开关当场置关；有连接 → `4006` 断开即送达，否则记待送达，下次握手先执行。
    // 只有心跳新鲜的连接才算「送达」；半开 / 已断的连接关了也当没送到，留给下次握手。
    const online = this.deps.connections.online(nodeId);
    const name = this.deps.nodes.get(nodeId)?.name ?? "";
    if (!this.deps.nodes.disableRemotely(nodeId)) return false;
    this.deps.audit?.({
      stage: "desktop_node_disabled",
      detail: { nodeId, name, ...(client === undefined ? {} : { client }) },
    });
    this.deps.connections.close(nodeId, DESKTOP_NODE_CLOSE.nodeDisabled, "NODE_DISABLED");
    this.deps.onBackgroundKilled?.(nodeId, "disabled");
    if (online) this.deps.nodes.remoteDisableDelivered(nodeId);
    return true;
  }

  /**
   * 远程关「信任这台电脑」（收紧，任一端可发，远程打不开）：下发 `trust_off`，节点转 main 关掉后回镜像，视图随即更新。
   * 节点离线时无从送达（本机信任是 main 的权威）——回 `desktop_offline`，让用户在电脑上关。
   */
  revokeTrust(nodeId: string): RevokeTrustResult {
    const node = this.deps.nodes.get(nodeId);
    if (node === null || node.status !== "active") return "node_not_found";
    if (!this.deps.connections.online(nodeId)) return "desktop_offline";
    const sent = this.deps.connections.send(nodeId, encodeDesktopNodeFrame({ type: "trust_off" }));
    // 镜像回来时用来记「哪端关的信任」（本机自报的分不出端，只记 remote / desktop 两档）。
    if (sent) this.trustOffRequested.add(nodeId);
    return sent ? "sent" : "desktop_offline";
  }

  /**
   * 扫码钉住第 2 步（规格 §4.4，ADR-0274 §5）：手机会话把 `{ approverPubKey, deviceName, mac }` 交来，DO 只登记「这把钥属于
   * 这条手机会话」并原样转给电脑——验 `mac`、加固确认、写入都在电脑上。只有手机 App 能当审批手机（web / 桌面不能）。
   */
  async pairApprover(input: {
    readonly client: string;
    readonly sessionId: string;
    readonly nodeId: string;
    readonly approverPubKey: string;
    readonly deviceName: string;
    readonly mac: string;
  }): Promise<PairApproverResult> {
    if (input.client !== "mobile") return { ok: false, error: "phone_required" };
    if (!(await isDesktopApproverPublicKey(input.approverPubKey)))
      return { ok: false, error: "invalid_key" };
    const node = this.deps.nodes.get(input.nodeId);
    if (node === null || node.status !== "active") return { ok: false, error: "node_not_found" };
    if (!this.deps.connections.online(input.nodeId)) return { ok: false, error: "desktop_offline" };
    const approverId = await desktopApproverIdOf(input.approverPubKey);
    const deviceName = desktopApproverName(input.deviceName);
    // 归属（这把钥属于哪条手机会话）只在电脑确认写入后落库：没验过 `mac` 的请求改不了已有手机的归属。
    const pairingId = this.deps.approvers.createPairing({
      nodeId: input.nodeId,
      approverId,
      sessionId: input.sessionId,
      deviceName,
      publicKey: input.approverPubKey,
    });
    const sent = this.deps.connections.send(
      input.nodeId,
      encodeDesktopNodeFrame({
        type: "approver_pair",
        pairingId,
        approverPubKey: input.approverPubKey,
        deviceName,
        mac: input.mac,
      }),
    );
    if (!sent) {
      this.deps.approvers.settlePairing(input.nodeId, pairingId, "unavailable");
      return { ok: false, error: "desktop_offline" };
    }
    return { ok: true, pairingId, approverId };
  }

  /** 手机结果页轮询：不存在 → null。 */
  approverPairingStatus(pairingId: string): DesktopApproverPairingStatus | null {
    const pairing = this.deps.approvers.pairing(pairingId);
    if (pairing === null) return null;
    if (
      pairing.status === "pending" &&
      this.deps.now().getTime() - Date.parse(pairing.createdAt) > DESKTOP_APPROVER_PAIRING_STALE_MS
    )
      return "expired";
    return pairing.status;
  }

  /**
   * 删某台电脑上的某部审批手机（收紧，三端都能发，ADR-0262 §3）：记欠删 + 在线即下发 `approver_remove`；
   * 离线时等它上线报镜像再补发。视图当场不再列出它。
   */
  removeApprover(nodeId: string, approverId: string, client?: string): RemoveApproverResult {
    const node = this.deps.nodes.get(nodeId);
    if (node === null || node.status !== "active") return "node_not_found";
    const approver = (node.mirror?.approvers ?? []).find((item) => item.approverId === approverId);
    if (approver === undefined) return "approver_not_found";
    this.requireRemoval(nodeId, approverId);
    // 删由 DO 写（加由镜像差异推出，ADR-0271 §2）。
    this.deps.audit?.({
      stage: "desktop_approver_changed",
      detail: {
        nodeId,
        name: node.name,
        action: "removed",
        approverId,
        deviceName: approver.deviceName,
        ...(client === undefined ? {} : { client }),
      },
    });
    return "removed";
  }

  /**
   * 镜像到了（握手 / 本机变化）：欠删的已从镜像里消失 → 清记录；镜像里有、但「欠删」或「DO 没有它的会话行」（会话已结束被巡检删掉，
   * 或根本不是经 DO 钉的）→ 再发一次删除。电脑离线期间发生的删除与手机登出都在这里补上。
   */
  private reconcileApprovers(nodeId: string, mirror: DesktopNodeMirror): void {
    const mirrored = new Set(mirror.approvers.map((approver) => approver.approverId));
    const removals = this.deps.approvers.removalsOf(nodeId);
    for (const approverId of removals)
      if (!mirrored.has(approverId)) this.deps.approvers.clearRemoval(nodeId, approverId);
    const known = new Set(this.deps.approvers.approvers().map((approver) => approver.approverId));
    for (const approverId of mirrored) {
      // 刚在电脑上确认写入（镜像先于结论帧到）：结成 `added` 并落归属；重钉先前删过的手机，欠删作废。
      if (this.deps.approvers.promotePending(nodeId, approverId)) {
        this.deps.approvers.clearRemoval(nodeId, approverId);
        continue;
      }
      if (known.has(approverId) && !removals.has(approverId)) continue;
      this.requireRemoval(nodeId, approverId);
    }
  }

  /** 记欠删并（在线时）下发 `approver_remove`；离线的等下次镜像补发。 */
  private requireRemoval(nodeId: string, approverId: string): void {
    this.deps.approvers.addRemoval(nodeId, approverId);
    this.deps.connections.send(
      nodeId,
      encodeDesktopNodeFrame({ type: "approver_remove", approverId }),
    );
  }

  /**
   * 审批手机的会话结束（规格 §2「审批手机的会话结束」）：删会话行，并通知镜像里有它的每台电脑删公钥（离线的上线时由
   * `reconcileApprovers` 补上）。server 不可达不当成结束。
   */
  private async sweepApprovers(verdicts: Map<string, Promise<SessionVerdict>>): Promise<void> {
    const records = this.deps.approvers.approvers();
    if (records.length === 0) return;
    for (const record of records) {
      if (!verdicts.has(record.sessionId))
        verdicts.set(record.sessionId, this.verdictOf(record.sessionId));
    }
    const nodes = this.deps.nodes.list().filter((node) => node.status === "active");
    for (const record of records) {
      if ((await verdicts.get(record.sessionId)) !== "ended") continue;
      this.deps.approvers.deleteApprover(record.approverId);
      for (const node of nodes) {
        if (!(node.mirror?.approvers ?? []).some((a) => a.approverId === record.approverId))
          continue;
        this.requireRemoval(node.nodeId, record.approverId);
      }
      console.warn(JSON.stringify({ event: "desktop_approver_session_ended" }));
    }
  }

  /** 下发前复验父会话（ADR-0262 §4）：已失效的会话收不到任何动作，节点当场移除。 */
  async dispatch(nodeId: string, frame: DesktopNodeDownFrame): Promise<DispatchResult> {
    // 急停 ≤ 60 s 生效：下发前现读 KV，不等 5 分钟巡检断连。
    if (!(await this.deps.config()).enabled) return { ok: false, error: "desktop_unavailable" };
    const node = this.deps.nodes.get(nodeId);
    if (node === null || node.status !== "active") return { ok: false, error: "node_removed" };
    const session = await this.sessionOf(node);
    if (session === "unavailable") return { ok: false, error: "session_unavailable" };
    if (session === "ended") {
      this.remove(nodeId, "session_ended");
      return { ok: false, error: "node_removed" };
    }
    if (!desktopNodeEnabled(node) || !this.deps.connections.online(nodeId))
      return { ok: false, error: "desktop_offline" };
    return this.deps.connections.send(nodeId, encodeDesktopNodeFrame(frame))
      ? { ok: true }
      : { ok: false, error: "desktop_offline" };
  }

  /**
   * 5 分钟巡检（只在有执行端连接时排）：急停 → 全部 `4003`；在线旧版 → `4008`；父会话按会话去重批量复验，失效的移除节点。
   * 回 true = 巡检后仍有在连的节点（调用方据此续排或撤掉巡检）。
   */
  async sweep(): Promise<boolean> {
    this.deps.nodes.deleteExpired();
    const config = await this.deps.config();
    const connected = this.deps.connections.connected();
    const nodeIds = [...new Set(connected.map((connection) => connection.nodeId))];
    if (!config.enabled) {
      for (const nodeId of nodeIds) {
        this.stopBackground(nodeId, "desktop_unavailable");
        this.deps.onBackgroundKilled?.(nodeId, "desktop_unavailable");
        this.deps.connections.close(
          nodeId,
          DESKTOP_NODE_CLOSE.accessRevoked,
          "DESKTOP_UNAVAILABLE",
        );
      }
      return false;
    }
    await this.enforceShellDisabled(nodeIds);
    for (const { nodeId, appVersion } of connected) {
      if (appVersion === null || !appVersionAllowed(config.minAppVersion, appVersion))
        this.deps.connections.close(nodeId, DESKTOP_NODE_CLOSE.appOutdated, "APP_OUTDATED");
    }
    const nodes = nodeIds
      .map((nodeId) => this.deps.nodes.get(nodeId))
      .filter((node): node is DesktopNode => node !== null);
    const verdicts = new Map<string, Promise<SessionVerdict>>();
    for (const node of nodes) {
      if (!verdicts.has(node.parentSessionId))
        verdicts.set(node.parentSessionId, this.sessionOf(node));
    }
    for (const node of nodes) {
      if ((await verdicts.get(node.parentSessionId)) === "ended")
        this.remove(node.nodeId, "session_ended");
    }
    await this.sweepApprovers(verdicts);
    return this.deps.connections.connected().length > 0;
  }

  /**
   * 运维回收后台命令（ADR-0277 §4）：急停与 `disabledCapabilities` 含 `shell` 时，这台电脑上的后台命令全部回收，原因分别记。
   * 收紧指令，尽力而为：离线的电脑下次握手 / 巡检再发（急停时握手就被 4003 拒，之前先发这一帧）。
   */
  private stopBackground(
    nodeId: string,
    reason: "desktop_unavailable" | "capability_disabled",
  ): void {
    this.deps.connections.send(
      nodeId,
      encodeDesktopNodeFrame({ type: "commands_stop_all", reason }),
    );
  }

  private async enforceShellDisabled(nodeIds: readonly string[]): Promise<void> {
    const config = await this.deps.config();
    if (!config.disabledCapabilities.includes("shell")) return;
    for (const nodeId of nodeIds) this.stopBackground(nodeId, "capability_disabled");
  }

  view(): DesktopNodesView {
    return {
      nodes: this.deps.nodes
        .list()
        .filter((node) => node.status === "active")
        .map((node) => this.viewOf(node)),
    };
  }

  private viewOf(node: DesktopNode): DesktopNodeView {
    const online = !node.disabledRemotely && this.deps.connections.online(node.nodeId);
    return {
      nodeId: node.nodeId,
      name: node.name,
      online,
      lastSeenAt: online ? this.deps.now().toISOString() : node.lastSeenAt,
      enabled: desktopNodeEnabled(node),
      disabledRemotely: node.disabledRemotely,
      trusted: node.mirror?.trusted === true,
      approvers: this.approversOf(node),
      commands: this.deps.commands?.(node.nodeId) ?? [],
      activity: this.deps.activity?.(node.nodeId) ?? [],
    };
  }

  /**
   * 这条手机会话在某台电脑上的审批手机（手机批准卡用，SIGLA-2253）：归属落在 DO、且这台电脑的镜像里有它、没欠删。
   * 不是 → null（这部手机不是这台电脑的审批手机，批准卡只读）。
   */
  approverOfSession(
    nodeId: string,
    sessionId: string,
  ): DesktopNodeView["approvers"][number] | null {
    const node = this.deps.nodes.get(nodeId);
    if (node === null || node.status !== "active") return null;
    const owned = new Set(
      this.deps.approvers
        .approvers()
        .filter((record) => record.sessionId === sessionId)
        .map((record) => record.approverId),
    );
    return this.approversOf(node).find((approver) => owned.has(approver.approverId)) ?? null;
  }

  /**
   * 动作确认推送的投递目标（SIGLA-2261）：这台电脑当前审批手机（镜像减欠删）落在 DO 的手机会话。电脑不在 / 没有审批手机 → 空。
   */
  approverSessions(nodeId: string): string[] {
    const node = this.deps.nodes.get(nodeId);
    if (node === null || node.status !== "active") return [];
    const current = new Set(this.approversOf(node).map((approver) => approver.approverId));
    return [
      ...new Set(
        this.deps.approvers
          .approvers()
          .filter((record) => current.has(record.approverId))
          .map((record) => record.sessionId),
      ),
    ];
  }

  /** 视图里的审批手机：镜像减去欠删的（远程删当场生效于三端显示）。 */
  private approversOf(node: DesktopNode): DesktopNodeView["approvers"] {
    const removals = this.deps.approvers.removalsOf(node.nodeId);
    return (node.mirror?.approvers ?? [])
      .filter((approver) => !removals.has(approver.approverId))
      .map(({ approverId, deviceName }) => ({ approverId, deviceName }));
  }

  private sessionOf(node: DesktopNode): Promise<SessionVerdict> {
    return this.verdictOf(node.parentSessionId);
  }

  private async verdictOf(sessionId: string): Promise<SessionVerdict> {
    try {
      return (await this.deps.verifySession(sessionId)) ? "valid" : "ended";
    } catch {
      return "unavailable";
    }
  }
}
