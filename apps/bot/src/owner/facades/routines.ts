import { RpcTarget } from "cloudflare:workers";

import type {
  CreateRoutineRequest,
  RoutineDetailView,
  RoutineView,
  RoutineWriteResult,
  UpdateRoutineRequest,
  WebhookAddressResult,
  WebhookDeliveryAcceptance,
  WebhookDeliveryRequest,
  WebhookDeliveryView,
  WebhookOversizedRequest,
  WebhookTestDeliveryResult,
} from "@sigla/routines/server";

import type { OwnerIdentity, OwnerKernel } from "../kernel/OwnerKernel";

/** Routine（routines，SIG-144）：定义的增删改、webhook 地址与来件（hooks 入口不走会话，Worker 已验 MAC）。 */
export class RoutinesFacade extends RpcTarget {
  readonly #k: OwnerKernel;

  constructor(k: OwnerKernel) {
    super();
    this.#k = k;
  }

  /** `GET /bots/:botId/routines`。null = 不是本所有者的 bot。 */
  listRoutines(identity: OwnerIdentity, botId: string): Promise<RoutineView[] | null> {
    this.#k.ensureOwner(identity);
    return this.#k.routines.list(botId);
  }

  /** `GET /bots/:botId/routines/:routineId`：Routine + 最近 20 个 Run。 */
  routineDetail(
    identity: OwnerIdentity,
    botId: string,
    routineId: string,
  ): Promise<RoutineDetailView | null> {
    this.#k.ensureOwner(identity);
    return this.#k.routines.detail(botId, routineId);
  }

  /** `POST /bots/:botId/routines`：表单自建。null = 不是本所有者的 bot。 */
  async createRoutine(
    identity: OwnerIdentity,
    botId: string,
    request: CreateRoutineRequest,
  ): Promise<RoutineWriteResult | null> {
    const k = this.#k;
    k.ensureOwner(identity);
    return k.routines.create(botId, request, await k.routineRuns.limits());
  }

  /** `PATCH /bots/:botId/routines/:routineId`：改字段 / 开关（自动下单的开关与预算不在这里，在执行环境）。 */
  async updateRoutine(
    identity: OwnerIdentity,
    botId: string,
    routineId: string,
    patch: UpdateRoutineRequest,
  ): Promise<RoutineWriteResult> {
    const k = this.#k;
    k.ensureOwner(identity);
    return k.routines.update(botId, routineId, patch, await k.routineRuns.limits());
  }

  /** `DELETE /bots/:botId/routines/:routineId`：false = 不存在。 */
  deleteRoutine(identity: OwnerIdentity, botId: string, routineId: string): Promise<boolean> {
    this.#k.ensureOwner(identity);
    return this.#k.routines.remove(botId, routineId);
  }

  /** `POST /bots/:botId/routines/:routineId/webhook`：「生成地址」（SIGLA-2439）。🔒 URL 与令牌不进任何日志。 */
  generateWebhookAddress(
    identity: OwnerIdentity,
    botId: string,
    routineId: string,
  ): Promise<WebhookAddressResult | "unavailable"> {
    this.#k.ensureOwner(identity);
    return this.#k.routineRuns.generateWebhookAddress(identity.userId, botId, routineId);
  }

  /** `DELETE /bots/:botId/routines/:routineId/webhook`：「撤销地址」。false = Routine 不存在。 */
  revokeWebhookAddress(identity: OwnerIdentity, botId: string, routineId: string): boolean {
    this.#k.ensureOwner(identity);
    return this.#k.webhooks.revokeWebhookAddress(botId, routineId);
  }

  /** `POST /bots/:botId/routines/:routineId/webhook/test`：「发一条测试来件」（SIGLA-2441），不经公网入口。 */
  sendTestWebhookDelivery(
    identity: OwnerIdentity,
    botId: string,
    routineId: string,
  ): Promise<WebhookTestDeliveryResult> {
    this.#k.ensureOwner(identity);
    return this.#k.routineRuns.sendTestWebhookDelivery(botId, routineId);
  }

  /** `GET /bots/:botId/routines/:routineId/webhook/deliveries`：投递记录。null = Routine 不存在。 */
  listWebhookDeliveries(
    identity: OwnerIdentity,
    botId: string,
    routineId: string,
  ): WebhookDeliveryView[] | null {
    this.#k.ensureOwner(identity);
    return this.#k.webhooks.listWebhookDeliveries(botId, routineId);
  }

  /**
   * hooks 入口的一次 DO RPC（SIGLA-2439，ADR-0305 §2）：Worker 已验 MAC。没有所有者行（从没登录过 / 已硬删）= 令牌不可能存在 →
   * `not_found`。
   */
  async acceptWebhookDelivery(request: WebhookDeliveryRequest): Promise<WebhookDeliveryAcceptance> {
    const k = this.#k;
    k.purger.refuseIfPurged();
    if (k.db.owner.get() === null) return { kind: "not_found" };
    return k.routineRuns.acceptWebhookDelivery(request);
  }

  /** hooks 入口 body 超 64 KiB（SIGLA-2441）：令牌认得出就记 `too_large`；入口照旧回 413。 */
  recordOversizedWebhookDelivery(request: WebhookOversizedRequest): void {
    const k = this.#k;
    k.purger.refuseIfPurged();
    if (k.db.owner.get() === null) return;
    k.webhooks.recordOversizedWebhookDelivery(request);
  }
}
