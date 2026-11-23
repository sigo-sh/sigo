import type { LifecycleTickOutcome } from "@sigla/bot/server";

/** 硬删后实例自重置（`ctx.abort`）前留的窗口：让本次调用正常返回、测试能看一眼清空后的存储。 */
const PURGED_RESET_DELAY_MS = 1_000;
/** 到期硬删挪出 SDK job driver 后的兜底：延后执行没跑成（实例先被驱逐）就在这之后再来一拍。 */
const PURGE_RETRY_MS = 3_600_000;

export interface OwnerPurgeDeps {
  readonly ctx: DurableObjectState;
  /** 经 Think 删光每个 bot 的线程（撤销在跑的 operation）。 */
  destroyThreads(): Promise<void>;
  /** 删本所有者在 R2 的全部冷归档（ADR-0328 §3）；幂等，失败就抛、整体重试。 */
  destroyArchive(): Promise<void>;
  /** dispose 各 bot 的 ThinkChat、断开全部连接。 */
  closeConnections(): void;
  /** 挂一拍生命周期节拍（兜底重试）。 */
  armRetry(at: string): Promise<void>;
  /** 销毁该所有者的云电脑（ADR-0254 §8）：实例、snapshot、R2 备份 / 产物 / 上传暂存、DO 存储；幂等。 */
  destroyComputer(): Promise<void>;
  /** 先按解绑处理 Channel（ADR-0306 §12）：释放身份索引、告诉 Telegram；失败就抛，整体重试。 */
  releaseChannel(): Promise<void>;
  ownerId(): string;
}

/**
 * 所有者硬删（SIGLA-1664）：删 Think session 与 R2 归档 → 断开连接 → 撤 alarm → 清空 DO 存储并落盘。之后本实例不再服务——内存里的 SDK
 * 状态（job 队列、harness 的建表标记）都指着已删的表——稍后自重置，下一次请求起一个全新的空实例。
 *
 * 到期硬删由生命周期节拍触发，而节拍回调跑在 SDK job driver 里：回调返回后 driver 还要写自己的表、重排 alarm。故节拍里的硬删
 * 先排一拍兜底、再挪到回调之外执行（硬删连兜底一起清掉）。
 */
export class OwnerPurge {
  /** 已硬删：存储已清空，本实例不再服务（等自重置）。 */
  purged = false;
  private readonly deps: OwnerPurgeDeps;
  private inLifecycleTick = false;
  /** 进行中的硬删：并发的 DELETE / 到期节拍共用同一次，不重复删。 */
  private running: Promise<void> | null = null;

  constructor(deps: OwnerPurgeDeps) {
    this.deps = deps;
  }

  /** 包住生命周期节拍回调：期间的硬删挪到回调之外。 */
  async duringLifecycleTick<T>(run: () => Promise<T>): Promise<T> {
    this.inLifecycleTick = true;
    try {
      return await run();
    } finally {
      this.inLifecycleTick = false;
    }
  }

  purge(): Promise<void> {
    if (this.purged) return Promise.resolve();
    return this.inLifecycleTick ? this.defer() : this.purgeOnce();
  }

  /** 已硬删、还没来得及自重置：立即重置（这次请求失败，下一次落到新实例）。 */
  refuseIfPurged(): void {
    if (this.purged) this.deps.ctx.abort("owner purged");
  }

  private async defer(): Promise<void> {
    await this.deps.armRetry(new Date(Date.now() + PURGE_RETRY_MS).toISOString());
    setTimeout(() => {
      // 失败只留痕：兜底那一拍会再来。
      this.purgeOnce().catch((error: unknown) => {
        console.error(
          JSON.stringify({
            event: "owner_purge_failed",
            error: error instanceof Error ? error.name : "unknown",
            user_id: this.deps.ownerId(),
          }),
        );
      });
    }, 0);
  }

  private purgeOnce(): Promise<void> {
    this.running ??= this.purgeNow().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async purgeNow(): Promise<void> {
    if (this.purged) return;
    const userId = this.deps.ownerId();
    await this.deps.releaseChannel();
    await this.deps.destroyThreads();
    // R2 归档与云电脑同理：清空 DO 存储之前删（之后就没有锚点了）
    await this.deps.destroyArchive();
    // 云电脑在清空 DO 存储之前销毁（ADR-0254 §8）：它是另一个 DO，存储清掉之后就没锚点了；失败让它整体重试。
    await this.deps.destroyComputer();
    this.deps.closeConnections();
    const { storage } = this.deps.ctx;
    await storage.deleteAlarm();
    await storage.deleteAll();
    await storage.sync();
    this.purged = true;
    console.warn(JSON.stringify({ event: "owner_purged", user_id: userId }));
    setTimeout(() => this.reset(), PURGED_RESET_DELAY_MS);
  }

  /** `abort` 以抛错结束当前执行，这里吞掉。 */
  private reset(): void {
    try {
      this.deps.ctx.abort("owner purged");
    } catch {
      // 预期内：abort 恒抛。
    }
  }
}

/** 生命周期节拍的结局留痕：活跃 / 无 owner 行不记，硬删由 `OwnerPurge` 自己记；不含用户内容（SIGLA-1646）。 */
export function logLifecycleOutcome(outcome: LifecycleTickOutcome, userId: string): void {
  if (outcome.kind === "active" || outcome.kind === "no_owner" || outcome.kind === "purged") return;
  console.warn(
    JSON.stringify({
      event: "owner_lifecycle",
      outcome: outcome.kind,
      ...("notice" in outcome ? { notice: outcome.notice } : {}),
      user_id: userId,
    }),
  );
}
