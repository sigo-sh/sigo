import {
  dormancyCheck,
  nextLifecycleTickAt,
  purgeAtFrom,
  purgeNoticeAt,
  purgePhase,
} from "../domain/calculators/ownerLifecycle";
import type { Owner } from "../domain/entities/owner";
import type { BotAccess } from "../domain/value-objects/botConfig";
import type { CoreRepositories } from "../infrastructure/sqlite/coreRepositories";
import type { OwnerNoticeOutcome, PlainOwnerNoticeKey } from "./PushService";

// 所有者状态与休眠（SIGLA-1624 / SIGLA-1664）：停用 / 恢复、休眠判定与唤醒、非活跃满 180 天硬删及 7 天预告。
//
// - **非活跃（已停用 / 休眠）**：撤掉全部定时 schedule 与检查节拍（Routine 开关不动，生效式本就含「所有者活跃」）；聊天照常。
// - **回到活跃**：重排 schedule、全部条件首检只定基线（错过的不补跑、期间的变化不补报），`purge_at` 置空。
// - **生命周期节拍**：每所有者一个一次性 schedule 链，常规一天一拍；非活跃时预告 / 到期时刻准点到。活跃的拍做休眠判定，
//   非活跃的拍做预告与硬删。硬删 = 壳的 `purge`（删 Think session → 清空 DO 存储），之后不再排下一拍。

/**
 * 休眠判定要问 server 的那一个数（bot → server 的 service binding 契约）：本所有者在仍有效设备上的活跃 `bot` 推送订阅数。
 * apps/server 的 `SessionRpc` 实现；推送栈没开时抛错（调用方不据此判休眠）。改契约先发 server 再发 bot。
 */
export interface BotPushSubscriptionCounter {
  activeBotPushSubscriptions(userId: string): Promise<number>;
}

/** 所有者级 schedule 的协作端口（apps/bot：`RoutineService` + Agents SDK Scheduler）。 */
export interface OwnerLifecyclePorts {
  /** 撤掉全部定时 schedule 与检查节拍（`RoutineService.disarmAll`）。 */
  disarmRoutines(): Promise<void>;
  /** 重排全部 schedule + 条件回基线（`RoutineService.rearmAll`）。 */
  rearmRoutines(): Promise<void>;
  /** 开着的 Routine 数（跨 bot 合计，routines 的仓储）。 */
  enabledRoutineCount(): number;
  /** 挂下一拍生命周期节拍（先撤掉已挂的）。 */
  armTick(at: string): Promise<void>;
  /** 本所有者在 server 的活跃 bot 推送订阅数；读失败抛错。 */
  activeBotSubscriptions(): Promise<number>;
  /** 所有者级系统通知（`PushService.ownerNotice`，不计配额）。 */
  notice(key: PlainOwnerNoticeKey, occurredAt: string): Promise<OwnerNoticeOutcome>;
  /** 硬删全部数据：删 Think session → 清空 DO 存储（含 alarm）。 */
  purge(): Promise<void>;
}

export interface OwnerLifecycleServiceDeps {
  readonly db: Pick<CoreRepositories, "owner">;
  readonly ports: OwnerLifecyclePorts;
  readonly now: () => Date;
}

export type ResumeResult =
  | { readonly ok: true; readonly owner: Owner }
  /** 开着的 Routine（跨 bot 合计）超过上限：先关掉 `mustDisable` 条再恢复（SIGLA-1660 同一口径）。 */
  | { readonly ok: false; readonly error: "active_routine_limit"; readonly mustDisable: number };

export type LifecycleTickOutcome =
  | { readonly kind: "no_owner" }
  | { readonly kind: "active" }
  | { readonly kind: "dormant"; readonly notice: OwnerNoticeOutcome | "no_subscriptions" }
  | { readonly kind: "waiting" }
  | { readonly kind: "purge_notice"; readonly notice: OwnerNoticeOutcome }
  | { readonly kind: "purged" };

export class OwnerLifecycleService {
  private readonly deps: OwnerLifecycleServiceDeps;

  constructor(deps: OwnerLifecycleServiceDeps) {
    this.deps = deps;
  }

  /** `POST /owner/stop`：已停用则原样返回；休眠转停用时 180 天倒计时从最初的非活跃起算。 */
  async stop(): Promise<Owner> {
    const owner = this.owner();
    if (owner.status !== "stopped") {
      this.deps.db.owner.setStatus("stopped", owner.purgeAt ?? purgeAtFrom(this.deps.now()));
      await this.deps.ports.disarmRoutines();
    }
    await this.armNextTick();
    return this.owner();
  }

  /** `POST /owner/resume`：开着的 Routine 超上限即拒绝（不改状态），回需关闭数。 */
  async resume(limits: { readonly maxActive: number }): Promise<ResumeResult> {
    const owner = this.owner();
    if (owner.status === "active") return { ok: true, owner };
    const enabled = this.deps.ports.enabledRoutineCount();
    if (enabled > limits.maxActive) {
      return { ok: false, error: "active_routine_limit", mustDisable: enabled - limits.maxActive };
    }
    await this.activate();
    return { ok: true, owner: this.owner() };
  }

  /**
   * 客户端带有效会话连上（`/me` 或 WS）：刷新 `last_connected_at`；休眠即唤醒（停用只能手动恢复）。顺带确保生命周期节拍在挂
   *（首次建 owner 行、或升级前的存量所有者）。
   */
  async connected(): Promise<Owner> {
    this.deps.db.owner.markConnected();
    if (this.owner().status === "dormant") await this.activate();
    else await this.armNextTick();
    return this.owner();
  }

  /**
   * 生命周期节拍到点 = 先排下一拍、再干活（ADR-0330 §2「先排后干」）：干活的任何一步抛错，周期链都不断。壳需要在干活前还有
   * 别的杂务（存储告警 / 留存清扫）时，自己先调 `armNextTick()`、再调 `runTick`。
   */
  async tick(access: BotAccess): Promise<LifecycleTickOutcome> {
    await this.armNextTick();
    return this.runTick(access);
  }

  /**
   * 节拍里的「干活」一步（不排下一拍：调用方已先 `armNextTick`）。硬删之后不再有下一拍——排好的那一拍随存储清空
   *（到期硬删挪出回调时，兜底重试那一拍顶替它，见 `OwnerPurge`）。`access` 不是 ok（全局暂停）时不判休眠：那期间客户端连不上
   *（`/me` 不碰 DO），「没连上」不是用户的选择——不入眠、不推送、不开始倒计时。已非活跃的倒计时照走。
   */
  async runTick(access: BotAccess): Promise<LifecycleTickOutcome> {
    const owner = this.deps.db.owner.get();
    if (owner === null) return { kind: "no_owner" };
    return owner.status !== "active"
      ? this.countdown(owner)
      : access === "ok"
        ? this.checkDormancy(owner)
        : { kind: "active" as const };
  }

  /** 排下一拍（先撤掉已挂的）；时刻只看当前状态，不依赖干活的结果。没有 owner 行 = 不排。 */
  async armNextTick(): Promise<void> {
    const owner = this.deps.db.owner.get();
    if (owner === null) return;
    await this.deps.ports.armTick(nextLifecycleTickAt(owner.purgeAt, this.deps.now()));
  }

  /** `DELETE /owner/data`：立即硬删（与到期同一路径）。 */
  purgeNow(): Promise<void> {
    return this.deps.ports.purge();
  }

  private async checkDormancy(owner: Owner): Promise<LifecycleTickOutcome> {
    const verdict = dormancyCheck(owner, this.deps.now());
    if (verdict === "active") return { kind: "active" };
    // 订阅数读不到：7 天档不判休眠（宁可多跑几天，不误伤）；30 天档照判，通知照投（server 查不到订阅就不发）。
    const subscriptions = await this.deps.ports.activeBotSubscriptions().catch(() => null);
    if (verdict === "needs_subscriptions" && subscriptions !== 0) return { kind: "active" };

    this.deps.db.owner.setStatus("dormant", purgeAtFrom(this.deps.now()));
    await this.deps.ports.disarmRoutines();
    if (subscriptions === 0) return { kind: "dormant", notice: "no_subscriptions" };
    const notice = await this.deps.ports
      .notice("owner_dormant", this.owner().statusChangedAt)
      .catch(() => "send_failed" as const);
    return { kind: "dormant", notice };
  }

  private async countdown(owner: Owner): Promise<LifecycleTickOutcome> {
    // 非活跃却没有 purge_at（不该出现）：从此刻补上倒计时，不立即删。
    const purgeAt = owner.purgeAt ?? this.backfillPurgeAt(owner);
    const now = this.deps.now();
    const phase = purgePhase(purgeAt, now);
    if (phase === "purge") {
      await this.deps.ports.purge();
      return { kind: "purged" };
    }
    if (phase === "waiting") return { kind: "waiting" };
    // 窗口内每拍都投（节拍准点到预告时刻，之后每日一拍）：幂等键按预告时刻派生，server 按它去重（投递记录留 7 天 = 整个窗口），
    // 投递失败 / 晚到的那拍下一拍自然补上。
    const noticeAt = purgeNoticeAt(purgeAt);
    const notice = await this.deps.ports
      .notice("purge_notice", noticeAt)
      .catch(() => "send_failed" as const);
    return { kind: "purge_notice", notice };
  }

  private backfillPurgeAt(owner: Owner): string {
    const purgeAt = purgeAtFrom(this.deps.now());
    this.deps.db.owner.setStatus(owner.status, purgeAt);
    return purgeAt;
  }

  private async activate(): Promise<void> {
    this.deps.db.owner.setStatus("active", null);
    await this.deps.ports.rearmRoutines();
    await this.armNextTick();
  }

  private owner(): Owner {
    const owner = this.deps.db.owner.get();
    if (owner === null) throw new Error("owner row missing");
    return owner;
  }
}
