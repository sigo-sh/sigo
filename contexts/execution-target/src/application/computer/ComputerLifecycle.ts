import type { RunSource } from "@sigla/agent-tooling";

import {
  cutComputerSettlement,
  EMPTY_COMPUTER_METERING,
  noteComputerMeteringSource,
  openComputerMetering,
  settledComputerUsage,
  type ComputerMeteringState,
  type ComputerUsageSettlement,
} from "../../domain/calculators/computer/computerMetering";
import {
  COMPUTER_KEEPALIVE_MS,
  COMPUTER_KEEPALIVE_TICK_MS,
  COMPUTER_STARTING_NOTICE_DELAY_MS,
  computerRebuildAfterSnapshotFailure,
  computerStandbyDecisionOf,
  computerWakePlanOf,
  EMPTY_COMPUTER_STATE,
  liveActiveRuns,
  type ComputerEnvironment,
  type ComputerSavedState,
  type ComputerWakePlan,
} from "../../domain/calculators/computer/computerStandby";
import {
  buildComputerStartEnv,
  type ComputerAccountContext,
} from "../../domain/calculators/computer/computerStartEnv";
import type { ComputerMachineStatus } from "../../domain/value-objects/computer/computerOutputProtocol";
import type { ComputerMachine } from "./computerMachine";

// 一台云电脑的生命周期（ADR-0254 §3 §4 §6）：三态 运行中 / 待机 / 启动中，无存储即没有电脑。
// - 起机 / 唤醒：只由 `computer__*` 调用触发；同时多个调用只起一次（挂起合并）；单设上限（KV `computer.bootTimeoutSec`），
//   不计入命令超时。唤醒顺序：snapshot 30 天内且镜像未变 → 从它恢复；否则干净镜像 + R2 恢复 `/workspace`，带 `environment`；
// - 并发（SIGLA-2205，ADR-0254 §5 / ADR-0259 §6）：同时在跑的调用 ≤ KV `computer.maxConcurrent`（缺省 4），超出的立即回
//   `computer_busy`、不排队；计数随 `begin` / `end` 增减。
// - 入待机：最后一次调用结束且无在用 Run 满阈值（KV `computer.idleStandbySec`）→ 先 R2 备份、再 snapshot（只能串行，SIGLA-2193
//   FINDINGS §5）→ 新记录落盘后删旧的 → 停实例；由壳的 alarm 驱动（`checkStandby`）。运行中 alarm 至少每分钟一跳，每跳给容器续命
//  （DO 被逐出后起机时设的空闲存活就失效，SIGLA-2158 FINDINGS §4）；
// - 意外停机：入待机时发现实例已被平台停了 → 不再保存，直接记为待机，下次唤醒回到上次待机的现场（运行期不做 checkpoint）。
// - 计量（SIGLA-2201，ADR-0255 §2）：计费区间 = 启动请求发出 → 停机完成（含空闲尾巴与 snapshot 保存）。每条命令结束、入待机时切一段
//   结算（区间 id 作幂等键）先落盘再报给 `BotOwner`（`settle`）；送达失败留在 pending，下次结算时带同一个 id 重报，重报不重扣。

/** 结算没送达时的 alarm 重报间隔（与运行中的检查节拍同频）。 */
const COMPUTER_SETTLE_RETRY_MS = COMPUTER_KEEPALIVE_TICK_MS;

/** 机器状态的持久化（壳给 DO 存储；读写同步、单线程）。 */
export interface ComputerStateStore {
  load(): ComputerSavedState | null;
  save(state: ComputerSavedState): void;
  /** 清掉机器状态 = 之后「没有电脑」（重置 / 硬删，ADR-0254 §7 §8）。 */
  clear(): void;
}

/** 推给客户端的机器状态（状态行，规格 §9.1）：`starting` 只在冷启动超过 ~2 s 时发。 */
export type ComputerStatus = ComputerMachineStatus;

export interface ComputerLifecycleDeps {
  readonly machine: ComputerMachine;
  readonly store: ComputerStateStore;
  readonly bootTimeoutMs: () => Promise<number>;
  readonly idleStandbyMs: () => Promise<number>;
  /**
   * 所有者同时在跑的 `computer__*` 调用上限（ADR-0254 §5 / ADR-0259 §6，KV `computer.maxConcurrent`，缺省 4）：
   * 第 N+1 条立即回 `computer_busy`、不排队。
   */
  readonly maxConcurrent: () => Promise<number>;
  /** 约一次入待机检查（壳设 DO alarm；后约的覆盖先约的，检查时会重新计算）。 */
  readonly scheduleCheck: (atMs: number) => Promise<void>;
  /** 撤掉已约的检查（重置 / 硬删后没有电脑，不再需要 alarm）。省略 = 不撤。 */
  readonly cancelCheck?: () => Promise<void>;
  /**
   * 上次重置留下的标记（ADR-0254 §7）：下次成功唤醒的结果带 `environment.rebuilt: reset`，读出即清。省略 = 不带。
   */
  readonly takePendingReset?: () => boolean;
  readonly onStatus?: (status: ComputerStatus) => void;
  /** 一段运行秒结算报给 `BotOwner`（扣平台额度，按 `settlementId` 幂等）；抛错 = 没送达，留着下次重报。 */
  readonly settle: (settlement: ComputerUsageSettlement) => Promise<void>;
  /**
   * 云电脑熔断（KV `computerCircuit`，ADR-0255 §8）：每次新调用前现读（≤ 60 s 生效；读失败 / 形状不对 fail-closed，缺键放行）。
   * true = 不起新机、本次调用回 `computer_unavailable`；已在跑的命令不经过这里，照常跑完。
   */
  readonly circuitOpen: () => Promise<boolean>;
  /**
   * 云电脑封禁（`BotComputer` 存储里的封禁记录，ADR-0256 §7 / SIGLA-2207）：每次新调用前现读。true = 不起新机、本次调用回
   * `computer_unavailable`；已在跑的命令不经过这里，照常跑完（封禁本身会把实例停掉）。省略 = 未接封禁。
   */
  readonly banned?: () => boolean;
  /** 结算区间 id（幂等键）。 */
  readonly newId: () => string;
  /** 保存 / 清理失败只留痕（事件名，不含用户内容）。 */
  readonly onError?: (event: string) => void;
  readonly now?: () => number;
}

export type ComputerWakeResult =
  | { readonly ok: true; readonly environment?: ComputerEnvironment }
  /** `busy` = 所有者并发已满（`computer_busy`）；其余（熔断 / 起机失败 / 超时）合并成 `computer_unavailable`。 */
  | { readonly ok: false; readonly reason?: "busy" };

export class ComputerLifecycle {
  private readonly deps: ComputerLifecycleDeps;
  /** 在跑的调用数（含等起机的）：> 0 不入待机。 */
  private callsInFlight = 0;
  /** 在途的起机：并发调用都等它。结束（成败）即清空。 */
  private booting: Promise<ComputerWakeResult> | null = null;
  /** 在途的入待机保存：期间来的调用等它做完再唤醒。 */
  private saving: Promise<void> | null = null;
  /** 在途的结算上报：串行，同一笔不并发重报。 */
  private settling: Promise<void> = Promise.resolve();
  /**
   * 重置代际（ADR-0254 §7）：每次重置 +1。在跑的命令结束时按它区分「被重置停掉」→ `computer_reset` 与「平台意外停机」→
   * `computer_interrupted`；重置前发起的调用对状态的写入也按它作废，免得把刚清掉的电脑又写回来。
   */
  private resetGeneration = 0;

  constructor(deps: ComputerLifecycleDeps) {
    this.deps = deps;
  }

  status(): ComputerStatus | "none" {
    const state = this.deps.store.load();
    if (state === null) return "none";
    if (this.booting !== null) return "starting";
    return state.standby ? "standby" : "running";
  }

  /** 能不能把用户上传直写工作区（SIGLA-2204）：入待机保存 / 起机过程中写会落在错误的一侧，一律先暂存 R2。 */
  acceptingUploads(): boolean {
    return this.booting === null && this.saving === null;
  }

  /** 一次调用开始：熔断闸 → 并发闸 → 记在用 Run（与它的来源，进计量），等在途的保存做完，再确保机器醒着。 */
  async begin(
    runId: string,
    account: ComputerAccountContext,
    source: RunSource,
  ): Promise<ComputerWakeResult> {
    this.callsInFlight += 1;
    // 熔断（ADR-0255 §8）：新调用一律回不可用（不起新机），不记活动、不开计费区间。已在跑的命令不经过这里，照常跑完。
    if (await this.deps.circuitOpen()) return { ok: false };
    // 封禁（ADR-0256 §7）：与熔断同一口径——不起新机、不碰机器，回 `computer_unavailable`；聊天不受影响。
    if (this.deps.banned?.() === true) return { ok: false };
    // 并发上限（ADR-0254 §5 / ADR-0259 §6）：超出的这条立即回 computer_busy，不排队、不碰机器。`end` 一定会把它从计数里减掉。
    if (this.callsInFlight > (await this.deps.maxConcurrent()))
      return { ok: false, reason: "busy" };
    this.touchRun(runId);
    this.updateMetering((metering) => noteComputerMeteringSource(metering, source));
    if (this.saving !== null) await this.saving;
    // 起机进行中不能只看 running()：容器 start 之后就报在跑，但出网拦截 / CA / 工作区恢复还没做完。
    if (this.booting === null) {
      const running = await this.deps.machine.running();
      if (this.booting === null && running) {
        const state = this.deps.store.load();
        if (state?.standby === true) this.deps.store.save({ ...state, standby: false });
        // 机器在跑却不在计费（升级前起的机）：从此刻起计。
        this.updateMetering((metering) => openComputerMetering(metering, this.nowMs()));
        return { ok: true };
      }
    }
    this.booting ??= this.wake(account).finally(() => {
      this.booting = null;
    });
    return this.withinBootLimit(this.booting);
  }

  /** 一次调用结束：记最后活动时间，结算到此刻，约下一次入待机检查。 */
  async end(runId: string, mark = this.resetGeneration): Promise<void> {
    this.callsInFlight -= 1;
    // 期间被重置：这台电脑已经不存在，这次调用不再写状态（重置自己已经把计费区间结清）。
    if (mark !== this.resetGeneration) return;
    this.touchRun(runId);
    await this.settleUpToNow({ close: false });
    await this.scheduleNextCheck();
  }

  /** Run 收尾（`BotOwner` 通知）：不再算在用。 */
  async runEnded(runId: string): Promise<void> {
    const state = this.deps.store.load();
    if (state === null || !(runId in state.activeRuns)) return;
    const activeRuns = { ...state.activeRuns };
    delete activeRuns[runId];
    this.deps.store.save({ ...state, activeRuns });
    await this.scheduleNextCheck();
  }

  /** 调用开始时代际（结束时带上，见 {@link end}）。 */
  mark(): number {
    return this.resetGeneration;
  }

  /**
   * 重置云电脑（ADR-0254 §7，规格 §2 / §9.5）：销毁实例、删 snapshot 与 R2 工作区备份（上传暂存由壳清），产物保留；
   * 在跑的命令回 `computer_reset`、Run 不中止；之后即「没有电脑」。幂等：没有电脑时再调也成功（无从删）。
   */
  async reset(): Promise<void> {
    this.resetGeneration += 1;
    // 在途的入待机保存先让它收尾：它会把状态写成待机，重置之后要清掉；反序会留下一条指向已删现场的记录。
    if (this.saving !== null) await this.saving.catch(() => undefined);
    const { machine, store } = this.deps;
    const state = store.load();
    // 先停实例：在跑的命令随之结束（Run 不中止，工具结果回 computer_reset）。
    await machine.stop().catch(() => this.deps.onError?.("computer_stop_failed"));
    if (state?.backup != null) {
      await machine
        .deleteWorkspaceBackup(state.backup)
        .catch(() => this.deps.onError?.("computer_backup_delete_failed"));
    }
    if (state?.snapshot != null) {
      await machine
        .deleteSnapshot(state.snapshot.id)
        .catch(() => this.deps.onError?.("computer_snapshot_delete_failed"));
    }
    // 计费区间到停机为止结清；没送达的 pending 随状态一起清掉——重置是用户主动的破坏性动作，接受丢掉最后一小段。
    await this.settleUpToNow({ close: true }).catch(() => undefined);
    store.clear();
    await this.deps.cancelCheck?.().catch(() => undefined);
    this.deps.onStatus?.("none");
  }

  /**
   * 封禁生效（SIGLA-2207，ADR-0256 §7）：立即销毁实例（在跑的命令按停机结束），**保留工作区 / snapshot / R2 备份**——设计稿承诺
   * 「你的文件还在」，解封后下次调用照常恢复现场；结清到停机为止的运行秒。之后 `computer__*` 由 {@link begin} 的封禁闸回
   * `computer_unavailable`，聊天不受影响。
   */
  async ban(): Promise<void> {
    // 停实例前先落盘（备份 + snapshot，同入待机序列）：设计稿承诺「你的文件还在」，解封后下次调用照常恢复现场。
    // 没有电脑（没状态、实例也没跑）就不凭空造一条待机状态。
    if (this.deps.store.load() === null && !(await this.deps.machine.running())) {
      this.deps.onStatus?.("none");
    } else {
      await this.enterStandby();
    }
    await this.deps.cancelCheck?.().catch(() => undefined);
  }

  /** alarm 到点：该入待机就入，没到点就重约。 */
  async checkStandby(): Promise<void> {
    if (this.saving !== null) return;
    // 没送达的结算（如入待机那一笔报失败）：机器停着也要重报，不能等到下次有人用云电脑。
    if ((this.deps.store.load()?.metering?.pending.length ?? 0) > 0) await this.flushPending();
    const idleMs = await this.deps.idleStandbyMs();
    const decision = computerStandbyDecisionOf(this.deps.store.load(), {
      nowMs: this.nowMs(),
      idleMs,
      callsInFlight: this.callsInFlight + (this.booting === null ? 0 : 1),
    });
    if (decision.kind === "wait") {
      await this.deps.machine.keepAlive(COMPUTER_KEEPALIVE_MS);
      await this.deps.scheduleCheck(this.nextTick(decision.atMs));
    }
    if (decision.kind !== "standby") return;
    this.saving = this.enterStandby().finally(() => {
      this.saving = null;
    });
    await this.saving;
  }

  private nowMs(): number {
    return (this.deps.now ?? Date.now)();
  }

  private updateMetering(change: (metering: ComputerMeteringState) => ComputerMeteringState): void {
    const state = this.deps.store.load() ?? EMPTY_COMPUTER_STATE;
    this.deps.store.save({ ...state, metering: change(state.metering ?? EMPTY_COMPUTER_METERING) });
  }

  /**
   * 切一段结算（先落盘）再上报。`close` = 机器已停、之后不再计费。上报失败不影响调用结果：留在 pending，下一次结算时重报。
   */
  private async settleUpToNow(cut: { readonly close: boolean }): Promise<void> {
    const nowMs = this.nowMs();
    this.updateMetering((metering) =>
      cutComputerSettlement(metering, { nowMs, settlementId: this.deps.newId(), close: cut.close }),
    );
    await this.flushPending();
  }

  /** 串行上报 pending；还有没送达的就约一次 alarm 重报（运行中的检查节拍会覆盖它，节拍本身不晚于重报间隔）。 */
  private async flushPending(): Promise<void> {
    this.settling = this.settling
      .then(() => this.flushSettlements())
      .catch(() => this.deps.onError?.("computer_settle_failed"));
    await this.settling;
    if ((this.deps.store.load()?.metering?.pending.length ?? 0) > 0) {
      await this.deps.scheduleCheck(this.nowMs() + COMPUTER_SETTLE_RETRY_MS);
    }
  }

  /** 按切出顺序上报 pending；遇到失败就停（保序），下次再从它开始。 */
  private async flushSettlements(): Promise<void> {
    for (const settlement of this.deps.store.load()?.metering?.pending ?? []) {
      try {
        await this.deps.settle(settlement);
      } catch {
        this.deps.onError?.("computer_settle_failed");
        return;
      }
      this.updateMetering((metering) => settledComputerUsage(metering, settlement.settlementId));
    }
  }

  private touchRun(runId: string): void {
    const state = this.deps.store.load() ?? EMPTY_COMPUTER_STATE;
    const nowMs = this.nowMs();
    this.deps.store.save({
      ...state,
      activeRuns: { ...liveActiveRuns(state.activeRuns, nowMs), [runId]: nowMs },
      lastActivityAtMs: nowMs,
    });
  }

  private async scheduleNextCheck(): Promise<void> {
    const decision = computerStandbyDecisionOf(this.deps.store.load(), {
      nowMs: this.nowMs(),
      idleMs: await this.deps.idleStandbyMs(),
      callsInFlight: this.callsInFlight,
    });
    if (decision.kind === "wait") await this.deps.scheduleCheck(this.nextTick(decision.atMs));
    if (decision.kind === "standby") await this.deps.scheduleCheck(this.nowMs());
  }

  /** 运行中的下一次检查：到点与续命节拍取早的。 */
  private nextTick(dueAtMs: number): number {
    return Math.min(dueAtMs, this.nowMs() + COMPUTER_KEEPALIVE_TICK_MS);
  }

  /**
   * 起机 / 唤醒（一次完整尝试，不限时）：结束前一直挂在 `booting` 上，后来的调用都等它——超时的那批调用先回不可用，但不会有第二次
   * 起机与它并发。成功即记成运行中。冷启动超过 ~2 s 才发 `starting`。
   */
  private async wake(account: ComputerAccountContext): Promise<ComputerWakeResult> {
    const generation = this.resetGeneration;
    const notice = setTimeout(
      () => this.deps.onStatus?.("starting"),
      COMPUTER_STARTING_NOTICE_DELAY_MS,
    );
    try {
      const result = await this.restore(account, COMPUTER_KEEPALIVE_MS);
      // 起机期间被重置：这台电脑已经不存在，刚起的实例要停掉、状态别再写回来（`restore` 可能刚写过计费游标）。
      if (generation !== this.resetGeneration) {
        await this.deps.machine.stop().catch(() => undefined);
        this.deps.store.clear();
        return { ok: false };
      }
      if (result.ok) {
        // 起机期间被封禁：实例照样要停掉，别把一个被停用的电脑留在跑（ADR-0256 §7）。
        if (this.deps.banned?.() === true) {
          await this.deps.machine.stop().catch(() => undefined);
          return { ok: false };
        }
        this.deps.store.save({
          ...(this.deps.store.load() ?? EMPTY_COMPUTER_STATE),
          standby: false,
        });
        this.deps.onStatus?.("running");
      } else {
        this.failedWake();
      }
      return result;
    } catch {
      if (generation === this.resetGeneration) this.failedWake();
      return { ok: false };
    } finally {
      clearTimeout(notice);
    }
  }

  /**
   * 唤醒失败：客户端别停在「启动中」，退回上次的状态（待机）；起机失败的机器已停，结清这段计费。上报不挡调用方拿到失败结果
   *（它在 `booting` 收尾里同步调用），没送达的由 alarm 重报。
   */
  private failedWake(): void {
    if (this.deps.store.load()?.standby === true) this.deps.onStatus?.("standby");
    void this.settleUpToNow({ close: true });
  }

  /** 单个调用等起机的上限（KV `computer.bootTimeoutSec`）：超时回不可用，起机本身照常跑完。 */
  private async withinBootLimit(booting: Promise<ComputerWakeResult>): Promise<ComputerWakeResult> {
    const limitMs = await this.deps.bootTimeoutMs();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<ComputerWakeResult>((resolve) => {
      timer = setTimeout(() => resolve({ ok: false }), limitMs);
    });
    try {
      return await Promise.race([booting, timedOut]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async restore(
    account: ComputerAccountContext,
    keepAliveMs: number,
  ): Promise<ComputerWakeResult> {
    const { machine, store } = this.deps;
    const env = buildComputerStartEnv(account);
    // 计费区间从启动请求发出那一刻起（ADR-0255 §2）。
    this.updateMetering((metering) => openComputerMetering(metering, this.nowMs()));
    const state = store.load();
    let plan: ComputerWakePlan = computerWakePlanOf(state, {
      imageVersion: await machine.imageVersion(),
      nowMs: this.nowMs(),
    });
    if (plan.kind === "snapshot") {
      try {
        await machine.start(env, { snapshotId: plan.snapshotId, keepAliveMs });
        return { ok: true, ...this.rebuiltEnvironment() };
      } catch {
        this.deps.onError?.("computer_snapshot_restore_failed");
        // 可能已经起来一半（从 snapshot 起了、后面的拦截 / CA 失败）：先停掉，重建必须从干净镜像起。
        await machine.stop().catch(() => undefined);
        plan = computerRebuildAfterSnapshotFailure(state);
      }
    }
    await machine.start(env, { keepAliveMs });
    if (plan.kind !== "rebuild") return { ok: true, ...this.rebuiltEnvironment() };
    if (plan.backup !== null) {
      try {
        await machine.restoreWorkspace(plan.backup);
      } catch {
        // 文件没恢复回来就不能当「环境已重建、文件仍在」继续跑：停掉，本次回不可用，下次调用再试。
        this.deps.onError?.("computer_workspace_restore_failed");
        await machine.stop().catch(() => undefined);
        return { ok: false };
      }
    }
    // 重置之后的第一次唤醒：现场已按用户要求清空，原因以 `reset` 为准（比分层的 snapshot / 镜像原因更贴近）。
    const reset = this.rebuiltEnvironment();
    if (reset.environment !== undefined) return { ok: true, ...reset };
    return { ok: true, environment: { rebuilt: true, reason: plan.reason } };
  }

  /** 重置后首次成功唤醒的 `environment`（读一次即清，唤醒失败不消耗）。 */
  private rebuiltEnvironment(): { readonly environment?: ComputerEnvironment } {
    if (this.deps.takePendingReset?.() !== true) return {};
    return { environment: { rebuilt: true, reason: "reset" } };
  }

  /** 入待机保存序列（备份 → snapshot → 落盘 → 删旧 → 停实例）。单步失败保留旧记录、照样停机（费用有界）。 */
  private async enterStandby(): Promise<void> {
    const { machine, store } = this.deps;
    if (!(await machine.running())) {
      // 平台已停了实例：现场停在上次待机（之后的改动丢失，ADR-0254 §6）。不知道它何时停的，计到此刻（宁高勿低）。
      this.markStandby();
      await this.settleUpToNow({ close: true });
      return;
    }
    const before = store.load() ?? EMPTY_COMPUTER_STATE;
    let backup = before.backup;
    let snapshot = before.snapshot;
    try {
      backup = await machine.backupWorkspace();
    } catch {
      this.deps.onError?.("computer_backup_failed");
    }
    try {
      const saved = await machine.snapshot();
      snapshot = {
        id: saved.id,
        imageVersion: await machine.imageVersion(),
        savedAtMs: this.nowMs(),
      };
    } catch {
      // 旧 snapshot 比刚写的备份旧：留着它下次会从旧现场恢复、盖掉更新的工作区，所以作废它，下次走「干净镜像 + R2」。
      this.deps.onError?.("computer_snapshot_failed");
      snapshot = null;
    }
    store.save({ ...(store.load() ?? before), backup, snapshot });
    // 只留最新一份：新的写成功（已落盘）之后才删旧的。
    if (before.backup !== null && backup !== before.backup) {
      await machine
        .deleteWorkspaceBackup(before.backup)
        .catch(() => this.deps.onError?.("computer_backup_delete_failed"));
    }
    if (before.snapshot !== null && snapshot !== before.snapshot) {
      await machine
        .deleteSnapshot(before.snapshot.id)
        .catch(() => this.deps.onError?.("computer_snapshot_delete_failed"));
    }
    await machine.stop().catch(() => this.deps.onError?.("computer_stop_failed"));
    this.markStandby();
    // 最后一段含空闲尾巴与 snapshot 保存，结算到停机完成。
    await this.settleUpToNow({ close: true });
  }

  private markStandby(): void {
    const state = this.deps.store.load() ?? EMPTY_COMPUTER_STATE;
    this.deps.store.save({ ...state, standby: true });
    this.deps.onStatus?.("standby");
  }
}
