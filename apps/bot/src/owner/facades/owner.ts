import { RpcTarget } from "cloudflare:workers";

import { buildUsageView, type UsageView, type UsageWindow } from "@sigla/bot/server";
import { parseSiglaEnv } from "@sigla/cors-policy";
import { isSubscriptionProvider } from "@sigla/model-access/server";

import { runArchiveProbe, type ArchiveProbeCommand } from "../archiveProbe";
import type { OwnerIdentity, OwnerKernel } from "../kernel/OwnerKernel";
import type { OwnerView, QuotaView, ResumeOwnerResult } from "../ownerAccount";

/** 所有者生命周期、配额 / 用量、会话撤销、staging 冷归档探针（核心「所有者」）。 */
export class OwnerFacade extends RpcTarget {
  readonly #k: OwnerKernel;

  constructor(k: OwnerKernel) {
    super();
    this.#k = k;
  }

  /**
   * 客户端连上（`GET /me`）：首次写 `owner` 行，之后每次更新 `last_connected_at`；休眠即唤醒（重挂 + 基线），并确保生命周期
   * 节拍在挂。
   */
  async checkIn(identity: OwnerIdentity): Promise<OwnerView> {
    this.#k.ensureOwner(identity);
    await this.#k.owners.connected();
    return this.#k.account.view();
  }

  /** `POST /owner/stop`：停用（不跑检查、不产生 Routine 来源的 Run、不检索、不推送；聊天照常）。 */
  async stopOwner(identity: OwnerIdentity): Promise<OwnerView> {
    this.#k.ensureOwner(identity);
    await this.#k.owners.stop();
    return this.#k.account.view();
  }

  /** `POST /owner/resume`：手动恢复；开着的 Routine 超上限即拒绝（回需关闭数）。 */
  async resumeOwner(identity: OwnerIdentity): Promise<ResumeOwnerResult> {
    this.#k.ensureOwner(identity);
    const result = await this.#k.owners.resume(await this.#k.routineRuns.limits());
    return result.ok ? { ok: true, owner: this.#k.account.view() } : result;
  }

  /** `DELETE /owner/data`：立即硬删全部 Bot 数据（与 180 天到期同一路径）。 */
  async deleteAllData(identity: OwnerIdentity): Promise<void> {
    this.#k.ensureOwner(identity);
    await this.#k.owners.purgeNow();
  }

  /** `GET /quota`：今日检索 / 推送配额余量。 */
  quotaView(identity: OwnerIdentity): Promise<QuotaView> {
    this.#k.ensureOwner(identity);
    return this.#k.account.quota();
  }

  /** `GET /usage`：窗口内按日 × bot 的用量（窗口由 Worker 校验过）。 */
  usageView(identity: OwnerIdentity, window: UsageWindow): UsageView {
    this.#k.ensureOwner(identity);
    return buildUsageView(this.#k.db, window, isSubscriptionProvider);
  }

  /**
   * server 推送的会话撤销（SIGLA-1906，ADR-0310，经 `SessionRevokeRpc`）：关掉挂在这些会话上的聊天连接。桌面节点连接不在此列
   *（父会话由下发前复验 + 5 分钟巡检管，ADR-0262 §4）。
   */
  closeSessions(sessionIds: readonly string[]): void {
    this.#k.sessionConnections.closeBySession(sessionIds);
  }

  /**
   * staging 冷归档实测入口（SIGLA-2009 硬性 AC，`routes/archiveProbe.ts` 只在 staging + 录了探针 token 时挂出）。只认
   * `archive-probe-*` 名下的 DO，摆设数据自己造，不碰真实所有者。
   */
  async archiveProbe(command: ArchiveProbeCommand): Promise<string> {
    const k = this.#k;
    if (parseSiglaEnv(k.env.SIGLA_ENV) !== "staging" || !k.env.ARCHIVE_PROBE_TOKEN) {
      throw new Error("archive probe disabled");
    }
    // 报告形状随操作变，RPC 上按 JSON 串传（结构化克隆的类型推不出 `Record<string, unknown>`）
    return JSON.stringify(
      await runArchiveProbe(command, {
        ownerName: k.ctx.id.name ?? "",
        db: k.db,
        runtime: k.runtime,
        databaseSize: () => k.ctx.storage.sql.databaseSize,
        loadOlder: (bot, beforeId, limit) => k.threads.loadOlder(bot, beforeId, limit),
      }),
    );
  }
}
