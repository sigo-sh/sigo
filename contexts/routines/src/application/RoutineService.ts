import type { ModelSlot } from "@sigla/agent-tooling";

import { conditionConnectionsUsable } from "../domain/calculators/routine/connector/conditionConnections";
import { nextFireAt } from "../domain/calculators/routine/nextFireAt";
import {
  routineBlocker,
  routineViewBlocker,
  violatesMinimumInterval,
  type RoutineActivationInput,
  type RoutineBlocker,
} from "../domain/calculators/routine/routineActivation";
import { proposedTaskSource } from "../domain/calculators/routine/routineTaskSource";
import { USER_TASK_SOURCE, type Routine, type RoutineTaskSource } from "../domain/entities/routine";
import {
  becomesWebhook,
  ProposeRoutineIntentSchema,
  routineCreatedResult,
  routineRejectedResult,
  routineUpdatedResult,
  RoutineUpdateIntentSchema,
  routineUpdateRejectedResult,
  type RoutineUpdateIntent,
} from "../domain/tools/proposeRoutineTools";
import { isConnectorCondition } from "../domain/value-objects/routine/condition";
import { ownerSchedulable } from "../domain/value-objects/routine/hostVocab";
import type {
  RoutineProposalResult,
  RoutineUpdateProposalResult,
} from "../domain/value-objects/routine/proposalProtocol";
import {
  ROUTINE_RECENT_RUNS,
  sameTrigger,
  type RoutineAutoTradeView,
  type RoutineDetailView,
  type RoutineView,
  type RoutineWriteError,
} from "../domain/value-objects/routine/routineProtocol";
import type { TemplateTrigger } from "../domain/value-objects/routine/templateTriggers";
import { TriggerSchema, type Trigger } from "../domain/value-objects/routine/trigger";
import type { RoutinesRepositories } from "../infrastructure/sqlite/routinesDatabase";
import { RunRejectedError, type ConnectorConditionReader, type RoutineHost } from "./ports";
import {
  CreateRoutineRequestSchema,
  toRoutineView,
  type CreateRoutineRequest,
  type UpdateRoutineRequest,
} from "./routineWire";

// Routine 用例（SIGLA-1660）：表单 / 模板两个入口的增删改、定时触发器的排程与到点执行。
//
// 排程 = 应用层用 `nextFireAt`（IANA 时区 + DST）算下一次，经 `RoutineAlarms` 端口挂一次性 schedule（apps/bot 用
// Agents SDK 的 Scheduler 实现）；到点先排下一次、再按生效式现算跑不跑——不生效就跳过、不补跑，Routine 行不改写，
// 条件恢复后下一个节拍自然跑。用户关掉的 Routine 撤掉 schedule、`next_fire_at` 置空，开回来再排。
// 条件触发器（SIGLA-1661）不挂逐条 schedule：检查节拍按间隔档归 `ConditionCheckService`，这里写完只通知它对齐节拍；
// 条件里点名的币在保存时用当次 meta 校验（存在且在主 dex）。三个入口（表单 / 模板 / 对话确认卡）同走这里。

/** 到点回调晚于这个时长（平台故障 / DO 长时间不可用）即视为错过，不补跑。 */
export const MAX_FIRE_LATENESS_MS = 15 * 60_000;

/** 定时 Routine 的一次性 schedule（apps/bot：Agents SDK Scheduler）。同一 Routine 恒只挂一个。 */
export interface RoutineAlarms {
  /** 挂到 `fireAt`（UTC ISO）；先撤掉该 Routine 已挂的。到点回调 `RoutineService.fire(routineId, fireAt, …)`。 */
  arm(routineId: string, fireAt: string): Promise<void>;
  disarm(routineId: string): Promise<void>;
}

/** 确认卡落库时给的审批出处（SIGLA-2027）：判 task 来源可信与否；`intent` 是模型原提的那份（「Edit first」比对 task 用）。 */
export interface ProposalOrigin {
  readonly sourceRunId: string | null;
  readonly reasonCodes: readonly string[];
  readonly intent: unknown;
}

/**
 * 交易执行环境里 Routine 的交易授权（ADR-0320 §7，SIG-91）：开与调高只在手机会话经执行环境 HTTP（不经 bot）；bot 只读现值（视图 / 引用约束），
 * 并在 Routine 删除 / 触发器改成 webhook 时撤销。执行环境不可达的处理由实现方定（读按「没开」、撤销按尽力而为）。
 */
/** 一条 Routine 的交易授权现值（执行环境给；已花按执行账本现算）。 */
export interface RoutineTradeGrant extends RoutineAutoTradeView {
  readonly routineId: string;
}

export interface RoutineTradeGrants {
  /** 这些 Routine 的授权现值（没开的不在结果里；已花按执行账本现算）。null = 执行环境读不到（≠ 没开，SIG-47）。 */
  list(routineIds: readonly string[]): Promise<readonly RoutineTradeGrant[] | null>;
  /** 撤掉一条 Routine 的授权（幂等）。 */
  revoke(routineId: string): Promise<void>;
}

/** 一条 Routine 在视图里的授权态：`unavailable` = 执行环境读不到（视图显示「暂时读不到」，不按没开渲染）。 */
interface RoutineGrantState {
  readonly grant: RoutineAutoTradeView | null;
  readonly unavailable: boolean;
}

const GRANT_UNAVAILABLE: RoutineGrantState = { grant: null, unavailable: true };
/** 刚建的 Routine：没开自动下单。 */
const NO_GRANT: RoutineGrantState = { grant: null, unavailable: false };

export interface RoutineLimits {
  /** 开着的 Routine 上限（KV `quota.maxActiveRoutines`，缺省 20）。 */
  readonly maxActive: number;
}

/** 条件触发器侧的两个协作端口（apps/bot：检查节拍 + HL meta）。 */
export interface ConditionRoutinePorts {
  /** 开着的条件 Routine 有变（增删改 / 开关）后对齐各档检查节拍（`ConditionCheckService.syncTicks`）。 */
  syncTicks(): Promise<void>;
  /** 当次 `metaAndAssetCtxs` 的主 DEX perp 币名（筛主 DEX 的规则归实现方，perps 的 `isMainDexPerpCoin`）；读失败抛错。 */
  perpCoins(): Promise<Iterable<string>>;
}

export interface RoutineServiceDeps {
  readonly db: RoutinesRepositories;
  /** 宿主（核心 bot）事实：Bot 名单、所有者状态、Run 记录。 */
  readonly host: RoutineHost;
  /** connector 条件读的连接事实（connectors 的连接仓储）。 */
  readonly connectors: ConnectorConditionReader;
  /** Routine 的交易授权（「允许自动下单」，SIG-91）：授权本身住交易执行环境，这里只读现值、在 Routine 删 / 改 webhook 时撤销。 */
  readonly tradeGrants: RoutineTradeGrants;
  readonly alarms: RoutineAlarms;
  readonly conditions: ConditionRoutinePorts;
  /**
   * Routine 生效式里 DO 之外 / 会变的那几项（与 `fire` / 条件检查同源）：列表 / 详情 / 写回执现算 `blocker`
   *（SIGLA-1671）。一次请求按模型槽各读一次。
   */
  readonly activation: (slot: ModelSlot) => Promise<Omit<RoutineActivationInput, "enabled">>;
  readonly now: () => Date;
  readonly newRunId: () => string;
  /** Routine 模板（核心的 `BOT_TEMPLATES` 里 Routine 那一半）；组合根注入。 */
  readonly templates?: readonly RoutineTemplate[];
  /**
   * 执行端列表（SIGLA-2259，规格 §6）：只为校验「允许使用你的电脑」绑定的那台存在且开着开关。不给 = 一台都没有（绑不了）。
   */
  readonly desktopNodes?: () => readonly { readonly nodeId: string; readonly enabled: boolean }[];
  /**
   * 发布闸 / 紧急关停关着的 connector（SIGLA-2402）：connector 条件引用它的连接时 Routine 不生效 / 不可写。现读（冷 DO 安全，SIG-21）：
   * 每个公开入口读一次、按值往下传，一次请求一份快照。不给 = 都开着。
   */
  readonly closedConnectors?: () => Promise<ReadonlySet<string>>;
}

/** 写 Routine 时的来源（确认卡落库 / 确认卡改；表单缺省 = 用户写的）。 */
export interface RoutineWriteSources {
  readonly taskSource?: RoutineTaskSource;
}

export type RoutineWriteResult =
  | { readonly ok: true; readonly routine: RoutineView }
  | { readonly ok: false; readonly error: RoutineWriteError };

/** 模板实例化里 Routine 那一半的模板常量（核心的 `BotTemplate` 满足它；Bot 那一半归核心）。 */
/** 模板实例化请求里 Routine 这一半（核心的 `FromTemplateRequest` 满足它）。 */
export interface FromTemplateRequest {
  readonly templateKey: string;
  /** 设备时区（定时触发器的 `tz`）。 */
  readonly timeZone: string;
  /** 按 App locale 翻好的模板文案；不给就用模板源文。 */
  readonly copy?: { readonly routineName: string; readonly task: string };
}

/**
 * 实例化用的模板（核心模板常量的 Routine 那一半 + 本 context 预置的触发器，组合根拼）。
 */
export interface RoutineTemplate {
  readonly key: string;
  readonly routine: {
    readonly name: string;
    readonly task: string;
    readonly trigger: TemplateTrigger;
    readonly modelSlot: ModelSlot;
  };
}

export type TemplateRoutineResult =
  | { readonly ok: true; readonly botId: string; readonly routine: RoutineView }
  | { readonly ok: false; readonly error: RoutineWriteError };

/** 到点执行时，生效式里 DO 之外 / 会变的那几项，现读。 */
export interface RoutineFireContext {
  /** 生效式里 DO 之外 / 会变的那几项，按模型槽现算（BYOK 只看这个槽引用的凭证，ADR-0241 §2）。 */
  activation(slot: ModelSlot): Promise<Omit<RoutineActivationInput, "enabled">>;
  /** 以 routine 来源发起 Run（`AgentRuntime.submit`）；模型接入不可用抛 `RunRejectedError`。 */
  submit(routine: Routine, runId: string): Promise<void>;
}

export type RoutineFireOutcome =
  /** 不是当前挂着的那一次（改过触发器 / 关过 / 删了），忽略。 */
  | { readonly kind: "stale" }
  /** 回调来得太晚，错过即不补跑。 */
  | { readonly kind: "late" }
  /** 到点但不生效。 */
  | { readonly kind: "skipped"; readonly blocker: RoutineBlocker }
  | { readonly kind: "submitted"; readonly runId: string };

/** 模板预置 Routine 的完整触发器：定时类补上设备时区，再过一遍 schema（tz 非法即抛）。 */
export function templateRoutineTrigger(template: RoutineTemplate, deviceTimeZone: string): Trigger {
  const { trigger } = template.routine;
  return TriggerSchema.parse(
    trigger.type === "schedule" ? { ...trigger, tz: deviceTimeZone } : trigger,
  );
}

/** 条件触发器里点名的币（`held` / `all` 不点名）。 */
function namedCoins(trigger: Trigger): string[] {
  if (trigger.type !== "condition") return [];
  return trigger.conditions.flatMap((condition) => {
    if (condition.kind === "price_cross") return [condition.coin];
    if (condition.kind === "margin_ratio" || isConnectorCondition(condition)) return [];
    return condition.target.scope === "coin" ? [condition.target.coin] : [];
  });
}

/** `update` 的附加项：来源。 */
type RoutineUpdateOptions = RoutineWriteSources;

export class RoutineService {
  private readonly deps: RoutineServiceDeps;

  constructor(deps: RoutineServiceDeps) {
    this.deps = deps;
  }

  /** 该 bot 的 Routine（按创建先后）。null = bot 不存在。 */
  async list(botId: string): Promise<RoutineView[] | null> {
    const { db } = this.deps;
    if (!this.deps.host.botExists(botId)) return null;
    const closed = await this.closedConnectors();
    const activations = new Map<ModelSlot, ReturnType<RoutineServiceDeps["activation"]>>();
    const routines = db.routines.listByBot(botId);
    const grants = await this.grantsOf(routines.map((routine) => routine.routineId));
    return Promise.all(
      routines.map(async (routine) => {
        let activation = activations.get(routine.modelSlot);
        if (activation === undefined) {
          activation = this.deps.activation(routine.modelSlot);
          activations.set(routine.modelSlot, activation);
        }
        return this.view(routine, await activation, closed, grants.of(routine.routineId));
      }),
    );
  }

  /** Routine + 最近 20 个 Run（新到旧）。null = 不存在或不属于该 bot。 */
  async detail(botId: string, routineId: string): Promise<RoutineDetailView | null> {
    const routine = this.owned(botId, routineId);
    if (routine === null) return null;
    const closed = await this.closedConnectors();
    const activation = await this.deps.activation(routine.modelSlot);
    const runs = this.deps.host.recentRuns(routineId, ROUTINE_RECENT_RUNS);
    return {
      routine: this.view(
        routine,
        activation,
        closed,
        (await this.grantsOf([routineId])).of(routineId),
        runs[0] ?? null,
      ),
      runs,
    };
  }

  /** 表单自建。null = bot 不存在。 */
  async create(
    botId: string,
    request: CreateRoutineRequest,
    limits: RoutineLimits,
    sources: RoutineWriteSources = {},
  ): Promise<RoutineWriteResult | null> {
    const { db } = this.deps;
    if (!this.deps.host.botExists(botId)) return null;
    const closed = await this.closedConnectors();
    const rejected = await this.rejectWrite(request.trigger, request.enabled, limits);
    if (rejected !== null) return { ok: false, error: rejected };
    if (!this.connectionsUsable(botId, request.trigger, closed)) {
      return { ok: false, error: "connection_unavailable" };
    }
    // webhook 触发器（ADR-0305 §6 / §9）：不能绑电脑，自动下单不随建带上——建好后在手机上的 Routine 设置里开（放权只在手机）。
    const webhook = request.trigger.type === "webhook";
    const desktopNodeId = webhook ? null : request.desktopNodeId;
    const nodeRejected = this.desktopNodeWriteError(desktopNodeId);
    if (nodeRejected !== null) return { ok: false, error: nodeRejected };
    const routine = db.routines.create({
      botId,
      name: request.name,
      task: request.task,
      trigger: request.trigger,
      modelSlot: request.modelSlot,
      enabled: request.enabled,
      nextFireAt: this.nextFireOf(request.trigger, request.enabled),
      taskSource: sources.taskSource ?? USER_TASK_SOURCE,
      desktopNodeId,
    });
    await this.syncAlarm(routine);
    return {
      ok: true,
      routine: this.view(routine, await this.deps.activation(routine.modelSlot), closed, NO_GRANT),
    };
  }

  /**
   * 对话确认卡确认后落库（`propose_routine` 执行，SIGLA-1661）：与表单同一份结构与校验，开着建；结果是模型与确认卡同读的
   * `RoutineProposalResult`。入参不过 schema 抛 `ZodError`（harness 报成 invalid_input）。routine 来源的 Run 不挂这个 tool，
   * 提案来自它的确认在 harness 侧就按拒绝收，这里不再区分。
   */
  async applyProposal(
    botId: string,
    input: unknown,
    limits: RoutineLimits,
    origin: ProposalOrigin,
  ): Promise<RoutineProposalResult> {
    const proposal = ProposeRoutineIntentSchema.parse(input);
    // 模型提的 Routine 恒不开自动下单：开它只能是用户在 Routine 设置面的显式操作（ADR-0218 §5 ③）。
    // 绑电脑（SIGLA-2264）：模型在提案里点名电脑，受理时已解析成 `desktopNodeId`（名字对不上当场拒绝），这里原样落库。
    const source = this.proposedSource(origin);
    return this.createForProposal(
      botId,
      {
        name: proposal.name,
        task: proposal.task,
        trigger: proposal.trigger,
        modelSlot: proposal.modelSlot,
        enabled: true,
        desktopNodeId: proposal.desktopNodeId ?? null,
      },
      limits,
      { taskSource: source },
    );
  }

  /**
   * 「Edit first」带修改批准（SIGLA-1841）：用户在弹层里改过的整份表单（含他自己显式开的自动下单预算）替代提案落库，
   * 与批准原提案是同一次审批结算——原卡随之进终态，不会再建第二条。
   */
  applyEditedProposal(
    botId: string,
    edited: unknown,
    limits: RoutineLimits,
    origin: ProposalOrigin,
  ): Promise<RoutineProposalResult> {
    const request = CreateRoutineRequestSchema.parse(edited);
    // 用户在弹层里亲手改了 task = 用户写的；task 原样（只改了触发器 / 名字 / 预算）仍按提案来源判
    const proposed = ProposeRoutineIntentSchema.safeParse(origin.intent);
    const taskSource =
      proposed.success && proposed.data.task === request.task
        ? this.proposedSource(origin)
        : USER_TASK_SOURCE;
    return this.createForProposal(botId, request, limits, { taskSource });
  }

  /** 确认卡落库的 task 来源：按审批的理由码与来源 Run 的持久位判（SIGLA-2027）。 */
  private proposedSource(origin: ProposalOrigin): RoutineTaskSource {
    return proposedTaskSource(
      origin,
      origin.sourceRunId === null ? null : this.deps.host.sourceRun(origin.sourceRunId),
    );
  }

  private async createForProposal(
    botId: string,
    request: CreateRoutineRequest,
    limits: RoutineLimits,
    sources: RoutineWriteSources,
  ): Promise<RoutineProposalResult> {
    const result = await this.create(botId, request, limits, sources);
    if (result === null) throw new Error("bot no longer exists");
    if (result.ok) return routineCreatedResult(result.routine.routineId, result.routine.name);
    if (result.error === "routine_not_found")
      throw new Error("unexpected routine_not_found on create");
    // 提案里的电脑在受理时已解析过；到落库这一步它被移除 / 关掉 → 按普通拒绝回执（不是内部错误）。
    if (result.error === "desktop_node_not_found")
      return routineRejectedResult("desktop_node_not_found");
    return routineRejectedResult(result.error);
  }

  /**
   * 对话确认卡确认后改 Routine（`propose_routine_update` 执行，SIGLA-2018，ADR-0242 §11）：只写 `task` 与触发器，走表单同一个
   * `update`（校验 / 重排同口径），自动下单 / 开关 / 名字 / 模型槽原样不动。卡上的「改前」与库里现值不一致（提议后用户在设置面
   * 改过）→ `routine_changed`，不覆盖。意图不过 schema 抛 `ZodError`。
   */
  async applyUpdateProposal(
    botId: string,
    input: unknown,
    limits: RoutineLimits,
    origin: ProposalOrigin,
  ): Promise<RoutineUpdateProposalResult> {
    const intent = RoutineUpdateIntentSchema.parse(input);
    const current = this.owned(botId, intent.routineId);
    if (current === null) return routineUpdateRejectedResult("routine_not_found");
    if (
      current.task !== intent.before.task ||
      !sameTrigger(current.trigger, intent.before.trigger) ||
      !(await this.sameUpdateEffects(current, intent))
    ) {
      return routineUpdateRejectedResult("routine_changed");
    }
    const triggerChanged = !sameTrigger(intent.after.trigger, current.trigger);
    const result = await this.updateWith(
      await this.closedConnectors(),
      botId,
      intent.routineId,
      {
        task: intent.after.task,
        // 触发器没变就不传：不重查币种、不重排
        ...(triggerChanged ? { trigger: intent.after.trigger } : {}),
      },
      limits,
      // task 换成了确认卡里的这份 → 来源改记提出它的 Run；没换 → 来源原样
      {
        taskSource:
          intent.after.task === current.task ? current.taskSource : this.proposedSource(origin),
      },
    );
    if (!result.ok) {
      if (result.error === "active_routine_limit") {
        // 不开新的一条（`enabled` 不在补丁里），不会撞开启上限
        throw new Error("unexpected active_routine_limit on update");
      }
      // 改 Routine 的确认卡不改绑定（SIGLA-2259），绑定的校验不会在这里失败。
      if (result.error === "desktop_node_not_found")
        throw new Error("unexpected desktop_node_not_found on update");
      // 对话提议只收 HL 条件（`ProposalTriggerSchema`），不引用连接。
      if (result.error === "connection_unavailable")
        throw new Error("unexpected connection_unavailable on update");
      return routineUpdateRejectedResult(result.error);
    }
    return routineUpdatedResult(result.routine.routineId, result.routine.name);
  }

  /** 改字段 / 开关。开回来时同样受上限约束；触发器或开关变了就重排。 */
  async update(
    botId: string,
    routineId: string,
    patch: UpdateRoutineRequest,
    limits: RoutineLimits,
    options: RoutineUpdateOptions = {},
  ): Promise<RoutineWriteResult> {
    return this.updateWith(await this.closedConnectors(), botId, routineId, patch, limits, options);
  }

  /** `update` 的实现：`closed` 由公开入口读好传进来（视图恒要，故恒读一次）。 */
  private async updateWith(
    closed: ReadonlySet<string>,
    botId: string,
    routineId: string,
    patch: UpdateRoutineRequest,
    limits: RoutineLimits,
    options: RoutineUpdateOptions = {},
  ): Promise<RoutineWriteResult> {
    const { db } = this.deps;
    const current = this.owned(botId, routineId);
    if (current === null) return { ok: false, error: "routine_not_found" };
    const trigger = patch.trigger ?? current.trigger;
    const enabled = patch.enabled ?? current.enabled;
    const rejected = await this.rejectWrite(trigger, enabled && !current.enabled, limits, {
      checkCoins: patch.trigger !== undefined,
    });
    if (rejected !== null) return { ok: false, error: rejected };
    // 引用的连接只在触发器新写时校验：后来被断开 / 调成关只让 Routine 不生效，别的字段照常能改（ADR-0297 §6）。
    if (patch.trigger !== undefined && !this.connectionsUsable(botId, patch.trigger, closed)) {
      return { ok: false, error: "connection_unavailable" };
    }
    // 触发器改成 webhook（ADR-0305 §6 / §9）：清掉电脑绑定与自动下单（预算与起算一起清），改回别的触发器不恢复；
    // 改离 webhook：当前地址立即作废（§1 / §3）。
    const toWebhook = becomesWebhook(current.trigger, trigger);
    const leavesWebhook = trigger.type !== "webhook" && current.trigger.type === "webhook";
    // 「允许使用你的电脑」只在真的改绑时校验：绑定的电脑被移除后字段保留原 id，别的字段照常能改（§6）。
    const desktopNodeId =
      trigger.type === "webhook" ? null : (patch.desktopNodeId ?? current.desktopNodeId);
    if (
      trigger.type !== "webhook" &&
      patch.desktopNodeId !== undefined &&
      patch.desktopNodeId !== current.desktopNodeId
    ) {
      const nodeRejected = this.desktopNodeWriteError(patch.desktopNodeId);
      if (nodeRejected !== null) return { ok: false, error: nodeRejected };
    }
    const reschedule = patch.trigger !== undefined || enabled !== current.enabled;
    db.routines.update(routineId, {
      name: patch.name ?? current.name,
      task: patch.task ?? current.task,
      trigger,
      modelSlot: patch.modelSlot ?? current.modelSlot,
      nextFireAt: reschedule ? this.nextFireOf(trigger, enabled) : current.nextFireAt,
      desktopNodeId,
    });
    if (enabled !== current.enabled) db.routines.setEnabled(routineId, enabled);
    // task 的来源（SIGLA-2027）：表单里 task 的文字真改了 = 用户亲手写的 → 清回用户写的（不可信来源随之解除）。两壳的编辑表单
    // 每次保存都带上 task（开自动下单也是同一个表单），所以只认文字变了，不认「带了 task」。确认卡改 task 由调用方给来源。
    const taskSource =
      options.taskSource ??
      (patch.task !== undefined && patch.task !== current.task
        ? USER_TASK_SOURCE
        : current.taskSource);
    if (
      taskSource.sourceRunId !== current.taskSource.sourceRunId ||
      taskSource.untrusted !== current.taskSource.untrusted
    ) {
      db.routines.setTaskSource(routineId, taskSource);
    }
    if (leavesWebhook) db.webhooks.revokeTokens(routineId);
    // 改成 webhook：执行环境里的自动下单授权（预算与起算一起）随之撤掉，改回别的触发器不恢复（ADR-0305 §6）
    if (toWebhook) await this.deps.tradeGrants.revoke(routineId);
    // 条件 Routine 开回来：关着期间的变化不补报（仓位异动的旧快照、价格窗口），首检重新定基线。
    if (enabled && !current.enabled && patch.trigger === undefined) {
      db.conditionStates.resetRoutineToBaseline(routineId);
    }
    const updated = db.routines.get(routineId)!;
    if (reschedule) await this.syncAlarm(updated);
    return {
      ok: true,
      routine: this.view(
        updated,
        await this.deps.activation(updated.modelSlot),
        closed,
        (await this.grantsOf([routineId])).of(routineId),
      ),
    };
  }

  /** 硬删；该 Routine 的 Run 保留（`routine_id` 置 NULL）。 */
  async remove(botId: string, routineId: string): Promise<boolean> {
    if (this.owned(botId, routineId) === null) return false;
    await this.deps.alarms.disarm(routineId);
    this.deps.db.routines.delete(routineId);
    this.deps.host.detachRoutine(routineId);
    // 执行环境里的交易授权随 Routine 一起撤（ADR-0320 §7）；撤不到时授权成孤行，无 Routine 来源的写不会读到它
    await this.deps.tradeGrants.revoke(routineId);
    await this.deps.conditions.syncTicks();
    return true;
  }

  /** 删 bot 前撤掉它全部 Routine 的 schedule（行由外键级联删；删完再调 `syncTicks` 对齐检查节拍）。 */
  async disarmBot(botId: string): Promise<void> {
    for (const routine of this.deps.db.routines.listByBot(botId)) {
      await this.deps.alarms.disarm(routine.routineId);
      await this.deps.tradeGrants.revoke(routine.routineId);
    }
  }

  /**
   * 所有者停用 / 休眠（SIGLA-1664）：撤掉全部定时 schedule（`next_fire_at` 置空）与检查节拍。Routine 的开关不动——
   * 生效式本就含「所有者活跃」，恢复后自然生效。调用前所有者状态已写成非活跃。
   */
  async disarmAll(): Promise<void> {
    const { db, alarms } = this.deps;
    for (const routine of db.routines.list()) {
      if (routine.nextFireAt !== null) db.routines.setNextFireAt(routine.routineId, null);
      await alarms.disarm(routine.routineId);
    }
    await this.deps.conditions.syncTicks();
  }

  /**
   * 所有者恢复 / 唤醒（SIGLA-1664）：开着的定时 Routine 从此刻起重排下一次（错过的不补跑），全部条件回到待命且首检只定
   * 基线，再对齐检查节拍。调用前所有者状态已写回活跃。
   */
  async rearmAll(): Promise<void> {
    const { db } = this.deps;
    for (const routine of db.routines.list()) {
      db.routines.setNextFireAt(
        routine.routineId,
        this.nextFireOf(routine.trigger, routine.enabled),
      );
      await this.syncAlarm(db.routines.get(routine.routineId)!, { ticks: false });
    }
    db.conditionStates.resetAllToBaseline();
    await this.deps.conditions.syncTicks();
  }

  /** 删 bot 之后：它的条件 Routine 没了，对齐检查节拍。 */
  syncConditionTicks(): Promise<void> {
    return this.deps.conditions.syncTicks();
  }

  /**
   * 模板实例化里 Routine 这一半：预置 Routine（开着）。Bot 与它的初始授予 / 官方 skill 入库归核心的实例化用例（apps/bot 组合根），
   * 经 `provisionBot` 回调在同一同步段里先建——校验（最小间隔 / 上限 / 币）在回调之前做完，失败不建 bot。之后与模板脱钩：文案与触发器都拷进库，
   * 模板常量再改也不回写。Routine 日内上限不挡启用——它只让当日命中不跑。模型接入不可用时模板可看不可启用，那条闸在调用方（先于本方法）。
   */
  async instantiateTemplateRoutine(
    request: FromTemplateRequest,
    limits: RoutineLimits,
    provisionBot: () => string,
  ): Promise<TemplateRoutineResult> {
    const { db } = this.deps;
    const template = this.template(request.templateKey);
    const trigger = templateRoutineTrigger(template, request.timeZone);
    const rejected = await this.rejectWrite(trigger, true, limits);
    if (rejected !== null) return { ok: false, error: rejected };
    const closed = await this.closedConnectors();

    // 建 bot 与建 Routine 之间没有 await：DO 把同一同步段里的写合成一次提交，不会只落下半个实例。
    const botId = provisionBot();
    const routine = db.routines.create({
      botId,
      name: request.copy?.routineName ?? template.routine.name,
      task: request.copy?.task ?? template.routine.task,
      trigger,
      modelSlot: template.routine.modelSlot,
      enabled: true,
      nextFireAt: this.nextFireOf(trigger, true),
    });
    await this.syncAlarm(routine);
    return {
      ok: true,
      botId,
      // 模板建的 Routine 不开自动下单（要用户在 Routine 设置面显式打开）
      routine: this.view(routine, await this.deps.activation(routine.modelSlot), closed, NO_GRANT),
    };
  }

  /**
   * schedule 到点：先排下一次（节拍恒往前走，不补跑），再按生效式现算——生效才以 routine 来源发起 Run，成功派活记
   * `last_checked_at`（定时 Routine 的「上次执行」）。不生效 / 晚到都不改写 Routine 行。
   */
  async fire(
    routineId: string,
    fireAt: string,
    context: RoutineFireContext,
  ): Promise<RoutineFireOutcome> {
    const { db, alarms } = this.deps;
    const routine = db.routines.get(routineId);
    if (routine === null || routine.trigger.type !== "schedule" || routine.nextFireAt !== fireAt) {
      return { kind: "stale" };
    }
    // 停用 / 休眠期间 schedule 已撤；竞态漏进来的这一次不再往下排（恢复 / 唤醒时 `rearmAll` 重排）。
    if (!this.schedulable()) {
      db.routines.setNextFireAt(routineId, null);
      await alarms.disarm(routineId);
      return { kind: "skipped", blocker: "owner_inactive" };
    }
    const now = this.deps.now();
    const due = new Date(fireAt);
    const next = nextFireAt(routine.trigger, now > due ? now : due).toISOString();
    db.routines.setNextFireAt(routineId, next);
    await alarms.arm(routineId, next);

    if (now.getTime() - due.getTime() > MAX_FIRE_LATENESS_MS) return { kind: "late" };
    const activation = () => context.activation(routine.modelSlot);
    const blocker = routineBlocker({ enabled: routine.enabled, ...(await activation()) });
    if (blocker !== null) return { kind: "skipped", blocker };

    const runId = this.deps.newRunId();
    try {
      await context.submit(routine, runId);
    } catch (error) {
      // 读生效式与派活之间模型接入变了（凭证失效 / 额度耗尽 / Routine 上限刚到）：同「不生效」，原因按此刻重算。
      if (error instanceof RunRejectedError) {
        const now = routineBlocker({ enabled: routine.enabled, ...(await activation()) });
        return { kind: "skipped", blocker: now ?? "credential" };
      }
      throw error;
    }
    db.routines.recordCheck(routineId, null);
    return { kind: "submitted", runId };
  }

  private template(key: string): RoutineTemplate {
    const template = this.deps.templates?.find((t) => t.key === key);
    if (template === undefined) throw new Error(`unknown template ${key}`);
    return template;
  }

  /**
   * 最小间隔（创建时校验）+ 新开一条时的生效上限（开着的、跨 bot 合计）+ 条件里点名的币存在且在主 dex（当次 meta；
   * 只在触发器是新写的时候查，开关 / 改名不重查）。
   */
  private async rejectWrite(
    trigger: Trigger,
    opensOne: boolean,
    limits: RoutineLimits,
    options: { readonly checkCoins: boolean } = { checkCoins: true },
  ): Promise<RoutineWriteError | null> {
    if (violatesMinimumInterval(trigger)) return "interval_too_short";
    if (opensOne && this.deps.db.routines.countEnabled() >= limits.maxActive) {
      return "active_routine_limit";
    }
    const coins = options.checkCoins ? namedCoins(trigger) : [];
    if (coins.length === 0) return null;
    let known: ReadonlySet<string>;
    try {
      known = new Set(await this.deps.conditions.perpCoins());
    } catch {
      return "market_data_unavailable";
    }
    return coins.every((coin) => known.has(coin)) ? null : "unknown_coin";
  }

  private schedulable(): boolean {
    return ownerSchedulable(this.deps.host.ownerStatus());
  }

  /**
   * 「允许使用你的电脑」（SIGLA-2259）的写入校验：null = 关（恒可）；非空须是一台存在、开着开关的电脑。绑定的电脑后来被移除不
   * 拦别的字段——字段保留原 id，可见条件自己不成立（§6）。
   */
  private desktopNodeWriteError(desktopNodeId: string | null): RoutineWriteError | null {
    if (desktopNodeId === null) return null;
    const nodes = this.deps.desktopNodes?.() ?? [];
    return nodes.some((node) => node.nodeId === desktopNodeId && node.enabled)
      ? null
      : "desktop_node_not_found";
  }

  private nextFireOf(trigger: Trigger, enabled: boolean): string | null {
    if (!enabled || trigger.type !== "schedule" || !this.schedulable()) return null;
    return nextFireAt(trigger, this.deps.now()).toISOString();
  }

  /** 定时触发器：逐条一次性 schedule；条件触发器：按档的检查节拍。 */
  private async syncAlarm(
    routine: Routine,
    options: { readonly ticks: boolean } = { ticks: true },
  ): Promise<void> {
    if (routine.nextFireAt === null) await this.deps.alarms.disarm(routine.routineId);
    else await this.deps.alarms.arm(routine.routineId, routine.nextFireAt);
    if (options.ticks) await this.deps.conditions.syncTicks();
  }

  /**
   * 改成 webhook 的卡写明了会清掉什么（ADR-0305 §10）：提议后自动下单开关 / 绑定的电脑变了 → 卡上的后果已不准，按 `routine_changed`
   * 拒。不改成 webhook 的卡没有这份快照，恒一致。
   */
  private async sameUpdateEffects(
    current: Pick<Routine, "routineId" | "desktopNodeId">,
    intent: RoutineUpdateIntent,
  ): Promise<boolean> {
    if (!becomesWebhook(intent.before.trigger, intent.after.trigger)) return true;
    const effects = intent.effects ?? { autoTradeCleared: false, unboundComputer: null };
    return (
      effects.autoTradeCleared === (await this.autoTradeOn(current.routineId)) &&
      (effects.unboundComputer?.nodeId ?? null) === current.desktopNodeId
    );
  }

  /** 执行环境里这些 Routine 的授权现值（`of` = 一条 Routine 在视图里的授权态：读到的现值 / 没开 / 读不到）。 */
  private async grantsOf(routineIds: readonly string[]): Promise<{
    readonly of: (routineId: string) => RoutineGrantState;
    readonly has: (routineId: string) => boolean;
  }> {
    const grants = routineIds.length === 0 ? [] : await this.deps.tradeGrants.list(routineIds);
    if (grants === null) return { of: () => GRANT_UNAVAILABLE, has: () => false };
    const byId = new Map(grants.map((grant) => [grant.routineId, grant]));
    return {
      of: (routineId) => ({ grant: byId.get(routineId) ?? null, unavailable: false }),
      has: (routineId) => byId.has(routineId),
    };
  }

  /**
   * 这条 Routine 此刻在执行环境里开着「允许自动下单」吗。执行环境读不到按没开（确认卡后果 / 引用约束沿用 SIG-91 的口径；视图另标读不到）。
   */
  async autoTradeOn(routineId: string): Promise<boolean> {
    return (await this.grantsOf([routineId])).has(routineId);
  }

  private owned(botId: string, routineId: string): Routine | null {
    const routine = this.deps.db.routines.get(routineId);
    return routine !== null && routine.botId === botId ? routine : null;
  }

  private view(
    routine: Routine,
    activation: Omit<RoutineActivationInput, "enabled">,
    closed: ReadonlySet<string>,
    grant: RoutineGrantState,
    lastRun = this.deps.host.recentRuns(routine.routineId, 1)[0] ?? null,
  ): RoutineView {
    return toRoutineView(
      routine,
      lastRun,
      grant.grant,
      routineViewBlocker(routine.enabled, {
        ...activation,
        connectionsUsable: this.connectionsUsable(routine.botId, routine.trigger, closed),
      }),
      routine.trigger.type === "webhook" ? this.deps.db.webhooks.view(routine.routineId) : null,
      grant.unavailable,
    );
  }

  /** 发布闸关着的 connector：现读（SIG-21）；没给端口 = 都开着。公开入口各读一次，结果按值往下传。 */
  private closedConnectors(): Promise<ReadonlySet<string>> {
    return this.deps.closedConnectors?.() ?? Promise.resolve(new Set<string>());
  }

  /** connector 条件引用的连接对这个 bot 可用（ADR-0297 §6）；生效式与写入校验同一份判定。 */
  private connectionsUsable(botId: string, trigger: Trigger, closed: ReadonlySet<string>): boolean {
    return conditionConnectionsUsable(trigger, {
      connections: this.deps.connectors.list(),
      grants: this.deps.connectors.grantsForBot(botId),
      closed,
    });
  }
}

/** 带修改批准后存档的意图（回执卡按它渲染）：与 `propose_routine` 的入参同一形状，不含自动下单（开关与预算在执行环境）。 */
export function routineIntentOf(request: CreateRoutineRequest) {
  const { name, task, trigger, modelSlot } = request;
  return { name, task, trigger, modelSlot };
}
