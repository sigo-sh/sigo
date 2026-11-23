import { DirectoryBackup } from "@cloudflare/sandbox";
import { DurableObject } from "cloudflare:workers";

import { runSelfArmedAlarm, trackAlarmWrites, type TrackedAlarmStorage } from "@sigla/durable-work";
import {
  BridgeComputerMachine,
  COMPUTER_KEEPALIVE_MS,
  computerArtifactKey,
  computerCallOpsOf,
  ComputerController,
  computerSettleOpsOf,
  computerUploadFileNameOf,
  computerUploadPath,
  computerUploadStagedPathOf,
  computerUploadStagingKey,
  computerUploadStagingPrefix,
  decodeComputerBanRecord,
  takeComputerEgressTokens,
  uploadFileName,
  type ComputerBanReason,
  type ComputerBanRecord,
  type ComputerEditFileRequest,
  type ComputerEditFileResult,
  type ComputerEgressBucketState,
  type ComputerExecRequest,
  type ComputerExecResult,
  type ComputerExportArtifactRequest,
  type ComputerExportArtifactResult,
  type ComputerMachine,
  type ComputerReadFileRequest,
  type ComputerReadFileResult,
  type ComputerSavedState,
  type ComputerStatus,
  type ComputerUploadRequest,
  type ComputerUploadResult,
  type ComputerWriteFileRequest,
  type ComputerWriteFileResult,
} from "@sigla/execution-target/server";

import type { Env } from "../bindings";
import {
  readComputerBootTimeoutMs,
  readComputerCircuit,
  readComputerIdleStandbyMs,
  readComputerMaxConcurrent,
} from "../platform/botConfig";
import type { ComputerEgressTakeRequest, ComputerEgressTakeResult } from "./ComputerEgress";
import { ContainerComputerMachine } from "./containerMachine";
import { ComputerLiveRelay } from "./liveOutput";
import { SnapshotRegistry } from "./snapshotRegistry";

/** 机器状态在 DO 存储里的键（同步 KV）。 */
const STATE_KEY = "computer.state";
/** 刚重置过、下次唤醒要回 `environment.rebuilt: reset` 的标记（ADR-0254 §7）。 */
const RESET_FLAG_KEY = "computer.resetPending";
/** 运营封禁记录（SIGLA-2207，ADR-0256 §7）：有条目 = 封禁中，`computer__*` 回 `computer_unavailable`。 */
const BAN_KEY = "computer.ban";
/** R2 工作区备份的 binding 名（`wrangler.jsonc`）。 */
const WORKSPACE_BUCKET = "COMPUTER_WORKSPACE";

/** alarm 的兜底间隔：入待机检查抛错时一分钟后重来（ADR-0330 §2「先排后干」）。 */
const COMPUTER_ALARM_FALLBACK_MS = 60_000;

/**
 * 云电脑 DO（ADR-0254 §2）：按所有者 id 命名，一个所有者至多一台；持有容器（`scheduling_policy: durable_object`）。`BotOwner`
 * 经 RPC 调它，它不知道线程 / 额度——那些归 `BotOwner`。`exec`（懒创建 + 起机合并 + 60 s 上限）；待机与恢复（SIGLA-2199）：
 * 机器状态（snapshot / 备份记录、在用 Run、最后活动时间）存本 DO 的同步 KV，入待机由本 DO 自己的 alarm 驱动，`BotOwner` 在 Run 收尾
 * 时调 `runEnded`；状态变化（启动中 / 运行中 / 待机）推回 `BotOwner` 发给客户端（状态行）。计量（SIGLA-2201）：每条命令结束与入待机时
 * 把运行秒结算经 RPC 报给 `BotOwner`（`settleComputerUsage`，区间 id 幂等）。熔断（SIGLA-2202）：每次调用前现读 KV `computerCircuit`，
 * 熔断时不起新机、回 `computer_unavailable`（已在跑的命令跑完）。产物（SIGLA-2203）：`exportArtifact` 把工作区文件字节经
 * `FixedLengthStream` 写进 R2（键 `artifacts/<owner>/<id>`），行的落账与下载接口归 `BotOwner`。并发闸（SIGLA-2205）：同时在跑的
 * `computer__*` 调用 ≤ KV `computer.maxConcurrent`（缺省 4），超出立即回 `computer_busy`、不排队；Run 收尾（含取消）时杀掉它起的
 * 全部进程（按 `SIGLA_RUN_ID` 认领，别的 Run 不受影响）。重置与硬删（SIGLA-2206）：`reset` 销毁实例、删 snapshot / R2 工作区备份 /
 * 上传暂存（产物保留），`destroy` 另删产物对象并清空本 DO 存储；两者幂等可重试。封禁（SIGLA-2207，ADR-0256 §7）：运营经 admin
 * 端点写本 DO 的封禁记录，生效即停实例、保留文件；封禁期间 `computer__*` 回 `computer_unavailable`、聊天不受影响。运营元数据
 *（ADR-0258 §4）：每次调用的耗时 / 退出码 / 错误码、出网字节、实例运行秒进结构化日志，命令文本与输出永不出本机。
 *
 * 机器的选择（SIGLA-2192 FINDINGS §6）：测试配置才有的 `COMPUTER_MACHINE` binding → 内存替身桥；否则 `ctx.container` → 真容器；
 * 都没有（本地 `wrangler dev` 没配容器）→ null，调用一律 `computer_unavailable`。不按「没有容器就自动降级成假机器」处理。
 *
 * 实时尾部输出（SIGLA-2197，ADR-0257 §4）：exec 的增量输出经 `ComputerLiveRelay` 合并后回推 `BotOwner`，由它只发给该 bot 在连的
 * 客户端；模型拿到的仍是 exec 返回的同一份输出（`ComputerController` 一个 buffer 两个去处）。断线重连不回放，最终态从线程快照来。
 *
 * 出网（SIGLA-2198，ADR-0256 §1–§3、§7）：容器的全部 HTTP(S) 经 `ComputerEgress` 入口；它判定放行后到这里扣本所有者按 host 的
 * 令牌桶（`takeEgressTokens`）。
 */
export class BotComputer extends DurableObject<Env> {
  private controllerInstance: ComputerController | undefined;
  /** (本所有者, host) 令牌桶。 */
  private readonly egressBuckets = new Map<string, ComputerEgressBucketState>();
  /** 本 DO 的 alarm 写一律经它：`runSelfArmedAlarm` 按写计数判断这一拍有没有重挂续命（SIG-52 review #7）。 */
  private readonly alarms: TrackedAlarmStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.alarms = trackAlarmWrites(ctx.storage);
    // DO 被逐出后重建：起机时设的容器空闲存活随旧实例失效，容器还在跑就立刻重设（SIGLA-2158 FINDINGS §4），下一跳 alarm 接着续。
    const container = ctx.container;
    if (container?.running === true) {
      ctx.waitUntil(container.setInactivityTimeout(COMPUTER_KEEPALIVE_MS).catch(() => undefined));
    }
  }

  async exec(request: ComputerExecRequest): Promise<ComputerExecResult> {
    return this.observed(async () => {
      const live = this.liveOutput(request);
      try {
        return await this.controller().exec(request, (chunk) => live.push(chunk));
      } finally {
        await live.close();
      }
    });
  }

  /** `computer__read_file` / `computer__write_file` / `computer__edit_file`（SIGLA-2200）：同 exec，唤醒 + 编排在 controller。 */
  readFile(request: ComputerReadFileRequest): Promise<ComputerReadFileResult> {
    return this.observed(() => this.controller().readFile(request));
  }

  writeFile(request: ComputerWriteFileRequest): Promise<ComputerWriteFileResult> {
    return this.observed(() => this.controller().writeFile(request));
  }

  editFile(request: ComputerEditFileRequest): Promise<ComputerEditFileResult> {
    return this.observed(() => this.controller().editFile(request));
  }

  /**
   * `computer__export_artifact`（SIGLA-2203，ADR-0257 §8）：文件字节经 R2 binding 写进产物对象（键 = `artifacts/<owner>/<id>`），
   * 回卡片的展示字段。行归 `BotOwner`（线程权威），这里不碰线程。
   */
  exportArtifact(request: ComputerExportArtifactRequest): Promise<ComputerExportArtifactResult> {
    return this.observed(() => this.controller().exportArtifact(request));
  }

  /**
   * 用户上传进工作区（SIGLA-2204，ADR-0257 §8）：机器在跑就直写 `/workspace/uploads/<文件名>`（重名追加序号）；
   * 待机 / 没有电脑就先暂存 R2，返回先占好的路径，**不唤醒机器**，下次 `computer__*` 调用唤醒后由 `flushStagedUploads` 落盘。
   */
  async uploadFile(request: ComputerUploadRequest): Promise<ComputerUploadResult> {
    if (request.bytes.byteLength > request.maxBytes) return { ok: false, error: "too_large" };
    const fileName = uploadFileName(request.fileName);
    if (fileName === null) return { ok: false, error: "invalid_name" };
    const ownerId = this.ctx.id.name;
    const machine = this.machine();
    if (ownerId === undefined || machine === null) return { ok: false, error: "unavailable" };
    // 封禁中不收新文件（SIGLA-2207）：上传不唤醒机器，但收下等于替停用的电脑存内容。
    if (this.banState() !== null) return { ok: false, error: "unavailable" };
    try {
      if (
        this.controller().status() === "running" &&
        this.controller().acceptingUploads() &&
        (await machine.running())
      ) {
        const path = await this.availableUploadPath(machine, fileName);
        await machine.writeFileBytes({
          path,
          content: bytesStream(request.bytes),
          sizeBytes: request.bytes.byteLength,
        });
        return { ok: true, path, staged: false };
      }
      const path = await this.availableStagedPath(fileName);
      const key = computerUploadStagingKey(ownerId, crypto.randomUUID(), path);
      await this.env.COMPUTER_WORKSPACE.put(key, request.bytes, {
        customMetadata: { path, sizeBytes: String(request.bytes.byteLength) },
      });
      return { ok: true, path, staged: true };
    } catch {
      console.error(JSON.stringify({ event: "computer_upload_failed", user_id: ownerId }));
      return { ok: false, error: "internal" };
    }
  }

  /**
   * 把 R2 里的暂存上传落进已唤醒的工作区（`ComputerController` 在每次 `computer__*` 唤醒后、执行前调）。
   * 落盘成功即删暂存；失败即抛、对象留着下次重试。目标是上传时已返回给用户消息的路径；真有同名文件才顺延序号。
   */
  async flushStagedUploads(machine: ComputerMachine): Promise<void> {
    const ownerId = this.ctx.id.name;
    if (ownerId === undefined) return;
    const prefix = computerUploadStagingPrefix(ownerId);
    const bucket = this.env.COMPUTER_WORKSPACE;
    let cursor: string | undefined;
    do {
      const listed = await bucket.list({ prefix, ...(cursor === undefined ? {} : { cursor }) });
      for (const object of listed.objects) {
        const intended = computerUploadStagedPathOf(ownerId, object.key);
        if (intended === null || object.size <= 0) {
          await bucket.delete(object.key).catch(() => undefined);
          continue;
        }
        const name = computerUploadFileNameOf(intended);
        const target = (await machine.statFile(intended)).exists
          ? await this.availableUploadPath(machine, name)
          : intended;
        const stored = await bucket.get(object.key);
        if (stored === null) continue;
        await machine.writeFileBytes({
          path: target,
          content: stored.body as ReadableStream<Uint8Array>,
          sizeBytes: stored.size,
        });
        await bucket.delete(object.key).catch(() => undefined);
      }
      cursor = listed.truncated ? listed.cursor : undefined;
    } while (cursor !== undefined);
  }

  /** Run 收尾（`BotOwner` 调）：先杀掉这条 Run 起的进程，再不再算在用（满阈值即可入待机）。 */
  async runEnded(runId: string): Promise<void> {
    const machine = this.machine();
    if (machine !== null) {
      // 进程回收先做（ADR-0254 §5）：Run 结束 / 取消即杀；杀失败不挡待机判定，下次唤醒 / 停机兜底收掉。
      await machine.killRun(runId).catch((error: unknown) => {
        console.error(
          JSON.stringify({
            event: "computer_kill_run_failed",
            user_id: this.ctx.id.name ?? null,
            error: error instanceof Error ? error.name : "unknown",
          }),
        );
      });
    }
    await this.controller().runEnded(runId);
  }

  /** 机器此刻的状态（`BotOwner` 在客户端连上时补发状态行用）。 */
  status(): ComputerStatus | "none" {
    return this.controller().status();
  }

  /** 当前封禁记录（`BotOwner` 的 `GET /computer` 用；null = 没封）。 */
  banState(): ComputerBanRecord | null {
    return decodeComputerBanRecord(this.ctx.storage.kv.get(BAN_KEY));
  }

  /**
   * 封禁（SIGLA-2207，ADR-0256 §7）：写 `BotComputer` 存储，**立即销毁实例**、结清运行秒；文件保留（设计稿承诺）。幂等：
   * 已封再封只更新理由与时刻。
   */
  async ban(reason: ComputerBanReason): Promise<void> {
    this.ctx.storage.kv.put(BAN_KEY, { reason, at: new Date().toISOString() });
    await this.controller().ban();
  }

  /** 解封（幂等：没封也成功）。下次 `computer__*` 调用照常唤醒，现场从保留的 snapshot / R2 备份恢复。 */
  unban(): void {
    this.ctx.storage.kv.delete(BAN_KEY);
  }

  /**
   * 重置云电脑（SIGLA-2206，ADR-0254 §7 / 规格 §2 §9.5）：销毁实例、删 snapshot 与 R2 工作区备份、清上传暂存；**产物保留**
   * （ADR-0258 §8）。在跑的命令回 `computer_reset`、Run 不中止（由 `ComputerLifecycle` 的重置代际保证）。幂等。
   */
  async reset(): Promise<void> {
    const ownerId = this.ctx.id.name;
    await this.controller().reset();
    // 下次唤醒告诉模型「现场是按用户要求清空的」（ADR-0254 §7）。
    this.ctx.storage.kv.put(RESET_FLAG_KEY, true);
    if (ownerId !== undefined) await this.deletePrefix(computerUploadStagingPrefix(ownerId));
  }

  /**
   * 所有者硬删（SIGLA-2206，ADR-0254 §8 / ADR-0258 §8）：重置那一步（实例、snapshot、R2 备份、上传暂存）+ 删产物对象 +
   * 清空本 DO 存储。幂等可重试：没有电脑 / 对象已删 / 存储已空都算成功。
   */
  async destroy(): Promise<void> {
    const ownerId = this.ctx.id.name;
    await this.reset();
    if (ownerId !== undefined) await this.deletePrefix(`artifacts/${ownerId}/`);
    await this.alarms.deleteAlarm().catch(() => undefined);
    await this.ctx.storage.deleteAll();
  }

  /** 入待机检查（ADR-0254 §3：alarm 驱动）。 */
  override async alarm(): Promise<void> {
    await runSelfArmedAlarm(this.alarms, {
      name: "computer_standby_check",
      fallbackMs: COMPUTER_ALARM_FALLBACK_MS,
      run: () => this.controller().checkStandby(),
    });
  }

  /**
   * (本所有者, host) 令牌桶（`ComputerEgress` 入口在判定放行后调）。内存态、不落 DO 存储（SIGLA-2199 评估）：只有容器在跑才有
   * 出网，DO 要无请求约 1 分钟以上才会被驱逐，而缺省每个桶 1 分钟就补满（`capacity` = `refillPerMinute`），驱逐时桶本来就是满的，
   * 重置等价；入待机后容器已停、没有出网。KV 若调成补满慢于驱逐间隔，驱逐会略放宽一次，不放大到超过一个满桶。
   */
  takeEgressTokens(request: ComputerEgressTakeRequest): ComputerEgressTakeResult {
    const take = takeComputerEgressTokens(
      this.egressBuckets.get(request.host),
      request.bucket,
      request.cost,
      Date.now(),
    );
    this.egressBuckets.set(request.host, take.state);
    return take.allowed ? { allowed: true } : { allowed: false, retryAfterSec: take.retryAfterSec };
  }

  /** 合并 + 回推 `BotOwner`；按所有者 DO 命名，别的所有者到不了这里，鉴权仍由 `BotOwner` 的连接门面做。 */
  private liveOutput(request: ComputerExecRequest): ComputerLiveRelay {
    const ownerId = this.ctx.id.name;
    return new ComputerLiveRelay(request.toolCallId, {
      send: async (chunk) => {
        if (ownerId === undefined) return;
        await this.env.BOT_OWNER.getByName(ownerId)
          .executionTarget()
          .computerOutput({
            botId: request.botId,
            ...chunk,
          });
      },
    });
  }

  private controller(): ComputerController {
    this.controllerInstance ??= new ComputerController({
      machine: this.machine(),
      store: {
        load: () => this.ctx.storage.kv.get<ComputerSavedState>(STATE_KEY) ?? null,
        save: (state) => this.ctx.storage.kv.put(STATE_KEY, state),
        // 重置 / 硬删后「没有电脑」（ADR-0254 §7 §8）：状态清掉，下一次调用从头懒创建。
        clear: () => this.ctx.storage.kv.delete(STATE_KEY),
      },
      bootTimeoutMs: () => readComputerBootTimeoutMs(this.env.BOT_CONFIG),
      idleStandbyMs: () => readComputerIdleStandbyMs(this.env.BOT_CONFIG),
      // 并发上限（SIGLA-2205，ADR-0254 §5）：每次调用前现读，改 KV 不发版。
      maxConcurrent: () => readComputerMaxConcurrent(this.env.BOT_CONFIG),
      // 产物字节写进 R2（SIGLA-2203）：键按所有者分前缀，和下载 / 删除同一推导；对象不带 TTL，随线程（删 bot）删。
      putArtifact: async (upload) => {
        const ownerId = this.ctx.id.name;
        if (ownerId === undefined) throw new Error("computer durable object has no name");
        const key = computerArtifactKey(ownerId, upload.artifactId);
        // R2 只收「已知长度」的流（Worker 运行时限制）：按导出报来的字节数包一层 FixedLengthStream，边收边写。
        const body = new FixedLengthStream(upload.sizeBytes);
        const piped = upload.content.pipeTo(body.writable);
        const object = await this.env.COMPUTER_WORKSPACE.put(key, body.readable, {
          httpMetadata: { contentType: upload.mime },
        }).catch(async (error: unknown) => {
          await piped.catch(() => undefined);
          throw error;
        });
        // 容器中途断掉会让流提前结束：大小不符即删对象、按导出失败回（不留半个文件）。
        if (object === null || object.size !== upload.sizeBytes) {
          await piped.catch(() => undefined);
          await this.env.COMPUTER_WORKSPACE.delete(key).catch(() => undefined);
          throw new Error("computer artifact size mismatch");
        }
      },
      // 云电脑熔断（SIGLA-2202，ADR-0255 §8）：每次调用前现读，熔断时不起新机、回 computer_unavailable；读失败 fail-closed。
      circuitOpen: async () => (await readComputerCircuit(this.env.BOT_CONFIG)) === "paused",
      // 运营封禁（SIGLA-2207，ADR-0256 §7）：同一个闸位，封禁时同样不起新机、回 `computer_unavailable`；聊天不受影响。
      banned: () => this.banState() !== null,
      // 上传暂存（SIGLA-2204）：唤醒后、执行前先落盘；上传本身不唤醒（`uploadFile` 判 status 后暂存）。
      flushUploads: (machine) => this.flushStagedUploads(machine),
      scheduleCheck: (atMs) => this.alarms.setAlarm(atMs),
      cancelCheck: () => this.alarms.deleteAlarm(),
      // 重置后的第一次唤醒（ADR-0254 §7）：结果带 `environment.rebuilt: reset`，拟器知道现场是按用户要求清空的。读出即清。
      takePendingReset: () => {
        const pending = this.ctx.storage.kv.get<boolean>(RESET_FLAG_KEY) === true;
        if (pending) this.ctx.storage.kv.delete(RESET_FLAG_KEY);
        return pending;
      },
      onStatus: (status) => this.statusChanged(status),
      // 计量（SIGLA-2201，ADR-0255 §2）：运行秒结算报给所有者 DO 扣平台额度，区间 id 作幂等键；没名字的 DO 不该存在，报不出就抛（留着重报）。
      settle: async (settlement) => {
        const ownerId = this.ctx.id.name;
        if (ownerId === undefined) throw new Error("computer durable object has no name");
        // 运营元数据（SIGLA-2207，ADR-0258 §4）：实例运行秒，只记元数据。
        this.opsLog("computer_settle", computerSettleOpsOf(settlement.runSeconds));
        await this.env.BOT_OWNER.getByName(ownerId)
          .executionTarget()
          .settleComputerUsage(settlement);
      },
      newId: () => crypto.randomUUID(),
      onError: (event) => {
        console.error(JSON.stringify({ event, user_id: this.ctx.id.name ?? null }));
      },
    });
    return this.controllerInstance;
  }

  /**
   * 一次 `computer__*` 调用的运营元数据（SIGLA-2207，ADR-0258 §4）：耗时 + 退出码 / 错误码，一条日志 = 一次调用。命令文本、
   * 输出、路径都不进来（白名单在 `computerOpsMetadata`）。抛错也记一条（`internal`），仍按原样往上抛。
   */
  private async observed<T>(work: () => Promise<T>): Promise<T> {
    const startedAt = Date.now();
    try {
      const result = await work();
      this.opsLog("computer_call", computerCallOpsOf(result, Date.now() - startedAt));
      return result;
    } catch (error) {
      this.opsLog(
        "computer_call",
        computerCallOpsOf({ error: "internal" }, Date.now() - startedAt),
      );
      throw error;
    }
  }

  /** 结构化运营日志：只有 `user_id` 与白名单字段，永不含内容（ADR-0258 §4）。 */
  private opsLog(event: string, metadata: Readonly<Record<string, string | number>>): void {
    // eslint-disable-next-line no-console -- 运营元数据是正常事件（一条调用 / 一段结算），不是告警。
    console.log(JSON.stringify({ event, user_id: this.ctx.id.name ?? null, ...metadata }));
  }

  /** 状态行（规格 §9.1）：推回 `BotOwner`，发给所有者在连的客户端；送达失败只留痕。 */
  private statusChanged(status: ComputerStatus): void {
    const ownerId = this.ctx.id.name;
    if (ownerId === undefined) return;
    this.ctx.waitUntil(
      this.env.BOT_OWNER.getByName(ownerId)
        .executionTarget()
        .computerStatus(status)
        .catch(() => {
          console.error(JSON.stringify({ event: "computer_status_push_failed", user_id: ownerId }));
        }),
    );
  }

  /**
   * 删 R2 里某个前缀下的全部对象（上传暂存 / 产物，SIGLA-2206）：对象已不在算成功；单个删除失败只留痕（事件名带个数，不带键），
   * 列对象本身失败即抛——调用方（硬删）留着可重试，别把「没删干净」当成功。
   */
  private async deletePrefix(prefix: string): Promise<void> {
    const bucket = this.env.COMPUTER_WORKSPACE;
    let cursor: string | undefined;
    let failed = 0;
    do {
      const listed = await bucket.list({ prefix, ...(cursor === undefined ? {} : { cursor }) });
      cursor = listed.truncated ? listed.cursor : undefined;
      const results = await Promise.allSettled(
        listed.objects.map((object) => bucket.delete(object.key)),
      );
      failed += results.filter((result) => result.status === "rejected").length;
    } while (cursor !== undefined);
    if (failed > 0) {
      console.error(
        JSON.stringify({
          event: "computer_r2_delete_failed",
          user_id: this.ctx.id.name ?? null,
          count: failed,
        }),
      );
    }
  }

  /** 下一份可用的工作区上传路径：从原名起逐个试 `-1` / `-2`…（重名不覆盖）。 */
  private async availableUploadPath(machine: ComputerMachine, fileName: string): Promise<string> {
    for (let sequence = 0; sequence < 1_000; sequence += 1) {
      const path = computerUploadPath(fileName, sequence);
      if (!(await machine.statFile(path)).exists) return path;
    }
    throw new Error("computer upload name exhausted");
  }

  /** 待机时同样先占路径：避开已经在 R2 里等落盘的其它上传。 */
  private async availableStagedPath(fileName: string): Promise<string> {
    const ownerId = this.ctx.id.name;
    if (ownerId === undefined) throw new Error("computer durable object has no name");
    const prefix = computerUploadStagingPrefix(ownerId);
    const taken = new Set<string>();
    let cursor: string | undefined;
    do {
      const listed = await this.env.COMPUTER_WORKSPACE.list({
        prefix,
        ...(cursor === undefined ? {} : { cursor }),
      });
      for (const object of listed.objects) {
        const path = computerUploadStagedPathOf(ownerId, object.key);
        if (path !== null) taken.add(path);
      }
      cursor = listed.truncated ? listed.cursor : undefined;
    } while (cursor !== undefined);
    for (let sequence = 0; sequence < 1_000; sequence += 1) {
      const path = computerUploadPath(fileName, sequence);
      if (!taken.has(path)) return path;
    }
    throw new Error("computer upload name exhausted");
  }

  private machine(): ComputerMachine | null {
    if (this.env.COMPUTER_MACHINE !== undefined) {
      // 测试桥按所有者分替身机器：DO 名 = 所有者 id（`getByName`）。
      const ownerId = this.ctx.id.name;
      if (ownerId === undefined) throw new Error("computer durable object has no name");
      return new BridgeComputerMachine(this.env.COMPUTER_MACHINE, ownerId);
    }
    const container = this.ctx.container;
    const ownerId = this.ctx.id.name;
    if (container === undefined || ownerId === undefined) return null;
    const token = this.env.COMPUTER_REGISTRY_TOKEN;
    // 出网 Worker 入口带所有者 id（props 由本 DO 定，容器改不了），起机时注册成容器的出网拦截（SIGLA-2198）；
    // 工作区备份按所有者分前缀（SIGLA-2199）。
    return new ContainerComputerMachine({
      container,
      egress: this.ctx.exports.ComputerEgress({ props: { ownerId } }),
      backups: new DirectoryBackup(container, this.ctx.exports.DirectoryBackupGateway, {
        binding: WORKSPACE_BUCKET,
        prefix: `${ownerId}/`,
      }),
      registry:
        token === undefined || token === ""
          ? null
          : new SnapshotRegistry({ token, repository: this.env.COMPUTER_SNAPSHOT_REPOSITORY }),
    });
  }
}

/** `ArrayBuffer` → `ReadableStream`（RPC 收字节，容器写入要流）。 */
function bytesStream(bytes: ArrayBuffer): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(bytes));
      controller.close();
    },
  });
}
