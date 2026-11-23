import { RpcTarget } from "cloudflare:workers";

import { utcDay } from "@sigla/bot/server";
import {
  computerRunCostUsd,
  type ComputerArtifact,
  type ComputerBanDirection,
  type ComputerBanReason,
  type ComputerBanRecord,
  type ComputerMachineStatus,
  type ComputerOutputChunk,
  type ComputerSettingsView,
  type ComputerUploadResult,
  type ComputerUsageSettlement,
  type DesktopApprovalRequestView,
  type DesktopApproverPairingStatus,
  type DesktopConfirmationFrame,
  type DesktopNodeDispatchResult,
  type DesktopNodeDownFrame,
  type DesktopNodeEnrollResult,
  type DesktopNodesView,
  type DesktopNodeTicketRequest,
  type DesktopNodeTicketResult,
  type DesktopSubmitApprovalResult,
  type PairApproverResult,
  type RemoveApproverResult,
  type RenameDesktopNodeResult,
  type RevokeTrustResult,
} from "@sigla/execution-target/server";
import { safeBN } from "@sigla/shared-kernel/server";

import type { OwnerIdentity, OwnerKernel } from "../kernel/OwnerKernel";

/**
 * 执行端（execution-target，SIG-140）：云电脑（产物、上传、状态、封禁 / 重置，以及 `BotComputer` 回推的输出 / 状态 / 计费）与桌面节点
 * （接入、ticket、收紧、审批手机，SIGLA-2245 / ADR-0262）。
 */
export class ExecutionTargetFacade extends RpcTarget {
  readonly #k: OwnerKernel;

  constructor(k: OwnerKernel) {
    super();
    this.#k = k;
  }

  /** `GET /bots/:botId/artifacts/:artifactId`（SIGLA-2203）：产物元数据；bot 不在本所有者 / 产物不属于该 bot → null。 */
  getArtifact(identity: OwnerIdentity, botId: string, artifactId: string): ComputerArtifact | null {
    this.#k.ensureOwner(identity);
    return this.#k.db.computerArtifacts.get(botId, artifactId);
  }

  /** `POST /bots/:botId/uploads`（SIGLA-2204）：用户上传进云电脑。bot 不在本所有者 → null。 */
  async uploadComputerFile(
    identity: OwnerIdentity,
    botId: string,
    fileName: string,
    bytes: ArrayBuffer,
  ): Promise<ComputerUploadResult | null> {
    const k = this.#k;
    k.ensureOwner(identity);
    if (k.db.bots.get(botId) === null) return null;
    return k.computers.uploadToComputer(botId, fileName, bytes);
  }

  /** `GET /computer`（SIGLA-2206）：Bot 设置「云电脑」区的状态 + 最近一次重置。 */
  computerView(identity: OwnerIdentity): Promise<ComputerSettingsView> {
    this.#k.ensureOwner(identity);
    return this.#k.computers.view();
  }

  /** 运营封禁 / 解封（SIGLA-2207）：幂等；没有这个所有者 → `owner_not_found`（路由 404）。 */
  async adminSetComputerBan(input: {
    readonly direction: ComputerBanDirection;
    readonly reason: ComputerBanReason;
  }): Promise<ComputerBanRecord | null | "owner_not_found"> {
    const k = this.#k;
    k.purger.refuseIfPurged();
    if (k.db.owner.get() === null) return "owner_not_found";
    return k.computers.setBan(input);
  }

  /** `POST /computer/reset`（SIGLA-2206，ADR-0254 §7）：销毁实例、删 snapshot 与工作区备份，产物保留；在跑的命令回 `computer_reset`。 */
  resetComputer(identity: OwnerIdentity): Promise<void> {
    this.#k.ensureOwner(identity);
    return this.#k.computers.reset(identity.client);
  }

  /** `BotComputer` 推来的 `computer__exec` 增量输出（SIGLA-2197）：只发给该 bot 在连、会话有效的客户端。 */
  computerOutput(output: ComputerOutputChunk & { readonly botId: string }): void {
    this.#k.computers.output(output);
  }

  /** `BotComputer` 推来的状态行（SIGLA-2199）。 */
  computerStatus(status: ComputerMachineStatus): void {
    this.#k.computers.status(status);
  }

  /**
   * 云电脑运行秒结算（SIGLA-2201，ADR-0255 §2）：按 `standard-1` 单价扣平台额度（消耗权威在本 DO）；按区间 id 幂等，重报回 false、不重扣。
   */
  settleComputerUsage(settlement: ComputerUsageSettlement): Promise<boolean> {
    const k = this.#k;
    return k.allowance.chargePlatformCost(() => {
      const costUsd = computerRunCostUsd(settlement.runSeconds);
      if (
        !k.db.computerSettlements.record(settlement, utcDay(new Date(settlement.endedAt)), costUsd)
      )
        return null;
      // 平台实打实花了：不论有没有桶可扣都记一笔运营指标（云电脑软闸的原料，ADR-0255 §8）；重报的同一区间已在上面返回，不重记。
      if (safeBN(costUsd).gt(0)) k.metrics.computerSpend({ costUsd });
      return costUsd;
    });
  }

  /** 动作确认状态（SIGLA-2246）：节点报 `confirmation_status` 转成展示帧。 */
  desktopConfirmation(frame: DesktopConfirmationFrame & { readonly botId: string }): void {
    this.#k.threads.desktopConfirmation(frame);
  }

  // —— 桌面节点（SIGLA-2245，ADR-0262，规格 §2）——

  /** 接入第一步：`client = desktop` 会话登记一台电脑，回 60 s 一次性接入码（原文，Worker 加 MAC 后交给客户端）。 */
  async enrollDesktopNode(identity: OwnerIdentity, name: string): Promise<DesktopNodeEnrollResult> {
    this.#k.ensureOwner(identity);
    // 父会话是节点的寿命（ADR-0262 §5）：没有会话 ID 就没法复验，不接入。
    if (!identity.sessionId) throw new Error("desktop node enrollment requires a session id");
    return this.#k.desktopNodes.enroll({
      client: identity.client,
      sessionId: identity.sessionId,
      name,
    });
  }

  /** 接入第二步：执行器带接入码与公钥认领；接入码过期 / 重用 → null。 */
  async claimDesktopNode(
    code: string,
    publicKey: string,
  ): Promise<{ nodeId: string; name: string } | null> {
    const k = this.#k;
    k.purger.refuseIfPurged();
    const node = await k.desktopNodes.claim(code, publicKey);
    return node === null ? null : { nodeId: node.nodeId, name: node.name };
  }

  /** 节点签名换一次性 WS ticket（±60 s、nonce 一次、复验父会话）。 */
  issueDesktopNodeTicket(request: DesktopNodeTicketRequest): Promise<DesktopNodeTicketResult> {
    const k = this.#k;
    k.purger.refuseIfPurged();
    k.db.desktopNodes.deleteExpired();
    return k.desktopNodes.issueTicket(request);
  }

  /** Bot 设置「执行端」区的电脑列表（只读镜像 + 在线判定）。 */
  desktopNodesView(identity: OwnerIdentity): DesktopNodesView {
    this.#k.ensureOwner(identity);
    return this.#k.desktopNodes.view();
  }

  /** 移除这台电脑（任一端）：`4005` 断开、删行，落所有者级审计。节点不属于本所有者 → false。 */
  removeDesktopNode(identity: OwnerIdentity, nodeId: string): boolean {
    this.#k.ensureOwner(identity);
    return this.#k.desktopNodes.remove(nodeId, "owner", identity.client);
  }

  /** 改名（三端都能发）：所有者内唯一，重名自动加序号；节点不存在 → `node_not_found`。 */
  renameDesktopNode(
    identity: OwnerIdentity,
    nodeId: string,
    name: string,
  ): RenameDesktopNodeResult {
    this.#k.ensureOwner(identity);
    return this.#k.desktopNodes.rename(nodeId, name);
  }

  /** 远程关「允许 Bot 使用这台电脑」（任一端，远程打不开）。 */
  disableDesktopNode(identity: OwnerIdentity, nodeId: string): boolean {
    this.#k.ensureOwner(identity);
    return this.#k.desktopNodes.disableRemotely(nodeId, identity.client);
  }

  /** 远程关「信任这台电脑」（任一端，远程打不开）。 */
  revokeDesktopNodeTrust(identity: OwnerIdentity, nodeId: string): RevokeTrustResult {
    this.#k.ensureOwner(identity);
    return this.#k.desktopNodes.revokeTrust(nodeId);
  }

  /** 三端电脑详情停一条后台命令（收紧，SIGLA-2256）。 */
  stopDesktopCommand(
    identity: OwnerIdentity,
    nodeId: string,
    commandId: string,
  ): Promise<"sent" | "not_found" | "not_running" | "desktop_offline"> {
    this.#k.ensureOwner(identity);
    return this.#k.desktopActions.stopCommand(nodeId, commandId);
  }

  /** 扫码钉住第 2 步（SIGLA-2252）：只有手机 App 的会话能钉（审批手机的寿命 = 这条手机会话）。 */
  async pairDesktopApprover(
    identity: OwnerIdentity,
    input: {
      readonly nodeId: string;
      readonly approverPubKey: string;
      readonly deviceName: string;
      readonly mac: string;
    },
  ): Promise<PairApproverResult> {
    this.#k.ensureOwner(identity);
    if (!identity.sessionId) return { ok: false, error: "phone_required" };
    return this.#k.desktopNodes.pairApprover({
      client: identity.client,
      sessionId: identity.sessionId,
      ...input,
    });
  }

  /** 手机结果页轮询扫码钉住的结论；不存在 / 不属于这台电脑 → null。 */
  desktopApproverPairing(
    identity: OwnerIdentity,
    nodeId: string,
    pairingId: string,
  ): DesktopApproverPairingStatus | null {
    const k = this.#k;
    k.ensureOwner(identity);
    const pairing = k.db.desktopApprovers.pairing(pairingId);
    if (pairing === null || pairing.nodeId !== nodeId) return null;
    return k.desktopNodes.approverPairingStatus(pairingId);
  }

  /** 手机批准卡（SIGLA-2253）：只给手机会话看；不存在 → null。 */
  desktopApproval(identity: OwnerIdentity, requestId: string): DesktopApprovalRequestView | null {
    this.#k.ensureOwner(identity);
    if (identity.client !== "mobile" || !identity.sessionId) return null;
    return this.#k.desktopActions.approvalView(identity.sessionId, requestId);
  }

  /** 手机提交批准 / 拒绝：DO 只认这条手机会话的审批手机，原样转给电脑验签。 */
  submitDesktopApproval(
    identity: OwnerIdentity,
    input: {
      readonly requestId: string;
      readonly approverId: string;
      readonly decision: "allow_once" | "deny";
      readonly ts: number;
      readonly signature: string;
    },
  ): Promise<DesktopSubmitApprovalResult> {
    this.#k.ensureOwner(identity);
    return this.#k.desktopActions.submitApproval({
      client: identity.client,
      sessionId: identity.sessionId ?? "",
      ...input,
    });
  }

  /** 删某台电脑上的某部审批手机（任一端，收紧）。 */
  removeDesktopApprover(
    identity: OwnerIdentity,
    nodeId: string,
    approverId: string,
  ): RemoveApproverResult {
    this.#k.ensureOwner(identity);
    return this.#k.desktopNodes.removeApprover(nodeId, approverId, identity.client);
  }

  /** 给节点下发一帧（下发前复验父会话）。 */
  dispatchToDesktopNode(
    nodeId: string,
    frame: DesktopNodeDownFrame,
  ): Promise<DesktopNodeDispatchResult> {
    return this.#k.desktopNodes.dispatch(nodeId, frame);
  }
}
