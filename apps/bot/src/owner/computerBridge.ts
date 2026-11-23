import { RunRejectedError, type Run } from "@sigla/bot/server";
import {
  computerArtifactKey,
  computerEntitled,
  computerOutputFrameOf,
  computerSettingsViewOf,
  computerStatusFrameOf,
  computerToolError,
  desktopCommandFinishedPrompt,
  type ComputerBanDirection,
  type ComputerBanReason,
  type ComputerBanRecord,
  type ComputerExportArtifactRequest,
  type ComputerExportArtifactResult,
  type ComputerMachineStatus,
  type ComputerOutputChunk,
  type ComputerSettingsView,
  type ComputerUploadResult,
  type DesktopCommandRecord,
} from "@sigla/execution-target/server";

import { readBotAccess, readComputerArtifactLimits } from "../platform/botConfig";
import { deploymentNetworkOf } from "../platform/hlInfo";
import type { OwnerKernel } from "./kernel/OwnerKernel";
import { recordPushOutcome } from "./pushes";
import type { AlarmParticipant } from "./routineAlarms";
import type { ThinkRuntimeDeps } from "./think/deps";

/**
 * 执行端（execution-target，SIG-140）在所有者 DO 这一侧的编排：云电脑 `BotComputer` 的端口（带账户上下文、产物落行）、上传、状态行与
 * 实时输出帧、封禁 / 重置留痕，以及桌面后台命令终态唤起 Run。
 */
export class ComputerBridge {
  private readonly k: OwnerKernel;
  /** 最近一次收到的云电脑状态（SIGLA-2199）；内存态，驱逐即丢、连上时现问。 */
  private lastStatus: ComputerMachineStatus | undefined;
  readonly alarms: AlarmParticipant;

  constructor(k: OwnerKernel) {
    this.k = k;
    this.alarms = {
      callbacks: {
        // 5 分钟巡检回调：巡检后没有执行端连接就撤掉 interval（有连接时由下一次建连再排）。
        sweepDesktopNodes: async () => {
          if (!(await k.desktopNodes.sweep())) await k.scheduler.desktopSweeps.disarm();
        },
      },
    };
  }

  private stub() {
    return this.k.env.COMPUTER.getByName(this.k.ownerId());
  }

  /** `computer__*` tool 的端口（ADR-0256 §5）：部署网络 + 所有者 master 地址作账户上下文，起机时经 buildComputerStartEnv 进容器（SIGLA-2198）。 */
  computerPort(): ReturnType<ThinkRuntimeDeps["computer"]> {
    const { k } = this;
    const account = {
      network: deploymentNetworkOf(k.env),
      accountAddresses: [k.db.owner.get()?.masterAddress].filter(
        (address): address is string => address !== undefined,
      ),
    };
    const stub = () => this.stub();
    return {
      exec: (request) => stub().exec({ ...request, account }),
      readFile: (request) => stub().readFile({ ...request, account }),
      writeFile: (request) => stub().writeFile({ ...request, account }),
      editFile: (request) => stub().editFile({ ...request, account }),
      // 产物（SIGLA-2203，ADR-0257 §8）：额度上限先现读 KV；每 Run 个数在这里判（线程 / Run 归本 DO），字节与 R2 归 BotComputer。
      exportArtifact: async (request: ComputerExportArtifactRequest) => {
        const limits = await readComputerArtifactLimits(k.env.BOT_CONFIG);
        if (k.db.computerArtifacts.countByRun(request.runId) >= limits.perRun) {
          return computerToolError(
            "artifact_rejected",
            `This reply already exported ${String(limits.perRun)} files, its limit. Tell the user to ask for the rest in a new message.`,
          );
        }
        const result: ComputerExportArtifactResult = await stub().exportArtifact({
          ...request,
          account,
          maxBytes: limits.maxBytes,
        });
        const card = "cards" in result ? result.cards[0] : undefined;
        if ("artifactId" in result && card !== undefined) {
          k.db.computerArtifacts.add({
            artifactId: result.artifactId,
            botId: request.botId,
            runId: request.runId,
            r2Key: computerArtifactKey(k.ownerId(), result.artifactId),
            name: card.name,
            fileName: card.fileName,
            mime: card.mime,
            sizeBytes: card.sizeBytes,
          });
        }
        return result;
      },
      runEnded: (runId) => stub().runEnded(runId),
    };
  }

  /**
   * 上传落盘入口（SIGLA-2204 的复用点）：`POST /bots/:botId/uploads` 与 `desktop__copy_to_computer`（SIGLA-2257）共用。
   * 权益、单文件上限（KV 现读）都在这儿判；字节交给 `BotComputer`（机器在跑直写，待机暂存 R2，不唤醒机器）。
   */
  async uploadToComputer(
    botId: string,
    fileName: string,
    bytes: ArrayBuffer,
  ): Promise<ComputerUploadResult> {
    const { k } = this;
    if (!computerEntitled(k.db.entitlement.get(), new Date())) {
      return { ok: false, error: "unavailable" };
    }
    if (await k.housekeeping.storageFull()) return { ok: false, error: "owner_storage_full" };
    const limits = await readComputerArtifactLimits(k.env.BOT_CONFIG);
    if (bytes.byteLength > limits.maxBytes) return { ok: false, error: "too_large" };
    return this.stub().uploadFile({ fileName, bytes, maxBytes: limits.maxBytes });
  }

  /** Bot 设置「云电脑」区的状态（运行中 / 待机 / 没有电脑）+ 最近一次重置（所有者级审计 `computer_reset`）。 */
  async view(): Promise<ComputerSettingsView> {
    const stub = this.stub();
    const [status, ban] = await Promise.all([stub.status(), stub.banState()]);
    const lastReset =
      this.k.db.audit.listOwnerEvents(50).find((event) => event.stage === "computer_reset") ?? null;
    return computerSettingsViewOf(status, lastReset, ban?.at ?? null);
  }

  /** 运营封禁 / 解封（SIGLA-2207，ADR-0256 §7 / ADR-0258 §2）：写 `BotComputer` 存储并落一条所有者级审计 `computer_banned`。 */
  async setBan(input: {
    readonly direction: ComputerBanDirection;
    readonly reason: ComputerBanReason;
  }): Promise<ComputerBanRecord | null> {
    const stub = this.stub();
    if (input.direction === "ban") await stub.ban(input.reason);
    else await stub.unban();
    this.k.db.audit.append({
      botId: null,
      approvalId: null,
      stage: "computer_banned",
      detail: { direction: input.direction, reason: input.reason },
    });
    return input.direction === "ban" ? stub.banState() : null;
  }

  /** 销毁实例、删 snapshot 与 R2 工作区备份 / 上传暂存，产物保留；落一条所有者级审计（记触发 client）。 */
  async reset(by: string): Promise<void> {
    await this.stub().reset();
    this.k.db.audit.append({
      botId: null,
      approvalId: null,
      stage: "computer_reset",
      detail: { by },
    });
  }

  /** 删一组产物对象（R2 不在 SQL 事务里）：已经不在算成功，失败只留痕（事件名带个数，不带键）。 */
  async deleteArtifactObjects(keys: readonly string[]): Promise<void> {
    const results = await Promise.allSettled(
      keys.map((key) => this.k.env.COMPUTER_WORKSPACE.delete(key)),
    );
    const failed = results.filter((result) => result.status === "rejected").length;
    if (failed > 0) {
      console.error(
        JSON.stringify({
          event: "computer_artifact_delete_failed",
          user_id: this.k.ownerId(),
          count: failed,
        }),
      );
    }
  }

  /**
   * 云电脑实时尾部输出（SIGLA-2197，ADR-0257 §4）：只发给该 bot 在连、会话有效的客户端。帧是纯展示（`sigla_computer_output`），不进
   * transcript / 模型上下文；断线重连不回放，最终态从线程快照里的 tool 结果来。
   */
  output(output: ComputerOutputChunk & { readonly botId: string }): void {
    if (this.k.db.bots.get(output.botId) === null) return;
    this.k.threads.broadcast(
      JSON.stringify(
        computerOutputFrameOf({
          toolCallId: output.toolCallId,
          seq: output.seq,
          chunk: output.chunk,
        }),
      ),
      output.botId,
    );
  }

  /**
   * 云电脑状态行（SIGLA-2199，规格 §9.1）：一台电脑归所有者、名下 bot 共用，发给所有在连、会话有效的线程连接（不分 bot）；记在内存里，新连接
   * 连上时补发（驱逐后丢了就现问 `BotComputer`）。
   */
  status(status: ComputerMachineStatus): void {
    const { k } = this;
    // 已硬删：表都没了（`BotComputer.destroy` 期间还会推一次 `none`），不再读权益、也不再发帧。
    if (k.purger.purged) return;
    this.lastStatus = status;
    if (!computerEntitled(k.db.entitlement.get(), new Date())) return;
    k.threads.broadcast(JSON.stringify(computerStatusFrameOf(status)));
  }

  /** 新连接补发一次当前机器状态（有云电脑权益、且确实有过这台电脑才发）。 */
  async sendStatus(connection: { send(message: string): void }): Promise<void> {
    if (!computerEntitled(this.k.db.entitlement.get(), new Date())) return;
    const status = this.lastStatus ?? (await this.stub().status());
    if (status === "none") return;
    this.lastStatus ??= status;
    connection.send(JSON.stringify(computerStatusFrameOf(status)));
  }

  /**
   * 后台命令进入终态（ADR-0277 §6，SIGLA-2256）：以 `desktop_command` 来源唤起启动它的 bot 一个 Run，读输出尾部回报，按正常推送规则推到
   * 手机。每条只到这里一次（镜像 `finished_at` 闸）。所有者非活跃 / 平台暂停 / bot 已删 / 模型接入不可用：不唤起，只把卡置终态（镜像已记）。
   */
  async desktopCommandFinished(
    record: DesktopCommandRecord,
    nodeName: string,
    outputAvailable: boolean,
  ): Promise<void> {
    const { k } = this;
    const skip = (reason: string) =>
      console.warn(
        JSON.stringify({ event: "desktop_command_wake_skipped", reason, user_id: k.ownerId() }),
      );
    if (record.state === "running") return;
    if (!k.ownerActive()) return skip("owner_inactive");
    if ((await readBotAccess(k.env.BOT_CONFIG)) !== "ok") return skip("paused");
    if (k.db.bots.get(record.botId) === null) return skip("bot_missing");
    k.router.attach(record.botId);
    let run: Run;
    try {
      run = await k.runtime.submit(
        record.botId,
        {
          text: desktopCommandFinishedPrompt({
            commandId: record.commandId,
            nodeName,
            status: {
              state: record.state,
              exitCode: record.exitCode,
              killedReason: record.killedReason,
            },
            outputAvailable,
          }),
          source: "desktop_command",
        },
        crypto.randomUUID(),
      );
    } catch (error) {
      if (error instanceof RunRejectedError) return skip(error.reason);
      throw error;
    }
    k.db.desktopCommands.setWakeRun(record.nodeId, record.commandId, run.runId);
    const outcome = await k.pushes
      .desktopCommandFinished(run, record.state)
      .catch(() => "failed" as const);
    recordPushOutcome(k.metrics, outcome, "desktop_command_finished", k.ownerId());
  }
}
