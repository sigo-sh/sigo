import { ownerStorageFull } from "@sigla/bot/server";
import { connectorLogLine } from "@sigla/connectors/server";

import {
  readBotAccess,
  readComputerOwnerStorageWarnBytes,
  readOwnerStorageHardCapBytes,
} from "../platform/botConfig";
import type { OwnerKernel } from "./kernel/OwnerKernel";
import { logLifecycleOutcome } from "./ownerPurge";
import { R2ArchiveStore } from "./r2ArchiveStore";
import type { AlarmParticipant } from "./routineAlarms";

/** 存储告警线已告警的 UTC 日期（同步 KV，SIGLA-2207，ADR-0258 §6）：同一日最多告警一条。 */
const STORAGE_WARN_DAY_KEY = "storage.warnDay";
/** 存储越过硬上限的起点（同步 KV，ADR-0328 §4）：有值 = 本轮越线已推送并排过强制搬家，回到线下即删。 */
const STORAGE_FULL_SINCE_KEY = "storage.fullSince";

/**
 * 所有者级的日常维护（SIGLA-1664 / ADR-0328 / ADR-0330 §2）：生命周期节拍（休眠 / 硬删预告 / 到期硬删，连带各项留存清理）、存储告警线与
 * 硬上限、冷归档的 R2 存储、回读索引后台回填。
 */
export class OwnerHousekeeping {
  private readonly k: OwnerKernel;
  private archive: R2ArchiveStore | null = null;
  readonly alarms: AlarmParticipant;

  constructor(k: OwnerKernel) {
    this.k = k;
    this.alarms = {
      callbacks: {
        ownerLifecycleTick: () => this.lifecycleTick(),
        // 回读索引的后台回填（SIGLA-2019）：做一批，没做完 1 秒后再排一批（每批一次 alarm，不占满单次请求）。失败只留痕，下一个 Run
        // 收尾会再排；回读前的对账照样兜底。
        backfillThreadIndex: async () => {
          if (k.runtime.threadIndex.backfillBatch()) {
            await k.scheduler.threadIndexBackfill.arm(new Date(Date.now() + 1000));
          }
        },
      },
    };
  }

  /** 冷归档正文的 R2 存储（ADR-0328）：实例内缓存最近几代，懒建。 */
  archiveStore(): R2ArchiveStore {
    return (this.archive ??= new R2ArchiveStore(this.k.env.BOT_ARCHIVE, () => this.k.ownerId()));
  }

  /**
   * 所有者存储越过硬上限没有（ADR-0328 §4）：KV `ownerStorage.hardCapMb`（缺省 6 GB）对 `sql.databaseSize`。Run 受理、命令受理、上传各判
   * 一次。刚越线：推送一次、立刻排强制压缩搬家与留存清理；回到线下清掉越线标记，下次越线再推。
   */
  async storageFull(): Promise<boolean> {
    const { ctx, env } = this.k;
    const hardCapBytes = await readOwnerStorageHardCapBytes(env.BOT_CONFIG);
    const bytes = ctx.storage.sql.databaseSize;
    const since = ctx.storage.kv.get<string>(STORAGE_FULL_SINCE_KEY);
    if (!ownerStorageFull(bytes, hardCapBytes)) {
      if (since !== undefined) ctx.storage.kv.delete(STORAGE_FULL_SINCE_KEY);
      return false;
    }
    if (since === undefined) {
      const at = new Date().toISOString();
      ctx.storage.kv.put(STORAGE_FULL_SINCE_KEY, at);
      console.warn(
        JSON.stringify({
          event: "owner_storage_full",
          user_id: this.k.ownerId(),
          storageBytes: bytes,
          hardCapBytes,
        }),
      );
      ctx.waitUntil(this.relieveStorage(at));
    }
    return true;
  }

  /**
   * 生命周期节拍到点：休眠判定 / 硬删预告 / 到期硬删（见 `OwnerPurge`）。先排后干（ADR-0330 §2）：第一行先排下一拍，之后各步各自 catch、
   * 只记 `errorClass`——任何一步抛错，这条周期链都不断。
   */
  private async lifecycleTick(): Promise<void> {
    const { k } = this;
    if (k.purger.purged) return;
    await k.owners.armNextTick();
    await this.step("storage_warn", () => this.warnIfStorageLarge());
    // 回到线下的恢复也靠这里兜一次（越线期间没人发消息就没人判）
    await this.step("storage_cap", async () => void (await this.storageFull()));
    // 删 bot 时没删成的 R2 归档（ADR-0328 §3）
    await this.step("archive_purge_retry", async () => {
      await k.runtime.coldArchive.retryPendingPurges();
    });
    // connector 内容 30 天过期（ADR-0299 §2，SIGLA-2398）
    await this.step("connector_content_sweep", async () => {
      await k.retention.sweep().catch((error: unknown) => {
        console.error(connectorLogLine("connector_content_sweep_failed", { user_id: k.ownerId() }));
        throw error;
      });
    });
    // 硬删 skill 后没换完的线程副本（ADR-0307 §3.3）
    await this.step("removed_skill_copies", () => k.skillLibrary.clearRemovedCopies());
    await this.step("webhook_sweep", () => this.sweepWebhookRecords());
    await this.step("owner_tick", async () => {
      const access = await readBotAccess(k.env.BOT_CONFIG);
      const outcome = await k.purger.duringLifecycleTick(() => k.owners.runTick(access));
      logLifecycleOutcome(outcome, k.ownerId());
    });
  }

  /** 节拍里的一步：抛错只记 `errorClass`（不含 message），不挡后面的步骤与下一拍。 */
  private async step(step: string, run: () => void | Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "lifecycle_step_failed",
          step,
          errorClass: error instanceof Error ? error.name : "unknown",
          user_id: this.k.ownerId(),
        }),
      );
    }
  }

  /**
   * webhook 来件记录留存（SIGLA-2441，ADR-0305 §3 / §11）：30 天前的来件、过期的去重键、作废满 30 天的令牌哈希。失败不挡生命周期节拍，下一拍
   * 接着做；每 Routine 200 条的上限在写入时就裁了。
   */
  private sweepWebhookRecords(): void {
    try {
      const swept = this.k.db.webhooks.sweep();
      if (swept.deliveries + swept.dedupe + swept.revokedTokens > 0) {
        console.log(
          JSON.stringify({ event: "routine_webhook_swept", ...swept, user_id: this.k.ownerId() }),
        );
      }
    } catch {
      console.error(
        JSON.stringify({ event: "routine_webhook_sweep_failed", user_id: this.k.ownerId() }),
      );
    }
  }

  /** 刚越过硬上限：推送一次 → 强制压缩搬家（热尾去 R2）→ 留存清理（connector 内容到期 ADR-0299 / webhook 记录）。各步失败只留痕。 */
  private async relieveStorage(at: string): Promise<void> {
    const { k } = this;
    await this.step("storage_full_notice", async () => {
      await k.pushes.ownerNotice("owner_storage_full", at);
    });
    await this.step("storage_full_compaction", () => k.runtime.forceCompaction());
    await this.step("storage_full_retention", async () => {
      await k.retention.sweep();
    });
    await this.step("storage_full_webhook_sweep", () => this.sweepWebhookRecords());
  }

  /**
   * 所有者 DO 存储告警线（SIGLA-2207，ADR-0258 §6）：KV `computer.ownerStorageWarnMb`（缺省 2 GB）。超线只写一条结构化告警，**不拦截**任何
   * 调用；每个 UTC 日最多一条（DO 同步 KV 记已告警的日期，驱逐后重记一次可接受）。
   */
  private async warnIfStorageLarge(): Promise<void> {
    const { ctx, env } = this.k;
    const thresholdBytes = await readComputerOwnerStorageWarnBytes(env.BOT_CONFIG);
    const bytes = ctx.storage.sql.databaseSize;
    if (bytes <= thresholdBytes) return;
    const day = new Date().toISOString().slice(0, 10);
    if (ctx.storage.kv.get<string>(STORAGE_WARN_DAY_KEY) === day) return;
    ctx.storage.kv.put(STORAGE_WARN_DAY_KEY, day);
    console.warn(
      JSON.stringify({
        event: "owner_storage_warn",
        user_id: this.k.ownerId(),
        storageBytes: bytes,
        thresholdBytes,
      }),
    );
  }
}
