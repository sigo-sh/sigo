import { Lifecycle } from "agents/lifecycle";
import { DurableObject } from "cloudflare:workers";

import { instrumentRpcTarget, traceRpcTarget } from "@sigla/observability/cloudflare";

import type { Env } from "../bindings";
import { BotsFacade } from "./facades/bots";
import { ChannelFacade } from "./facades/channel";
import { ConnectorsFacade } from "./facades/connectors";
import { ExecutionTargetFacade } from "./facades/executionTarget";
import { ModelAccessFacade } from "./facades/modelAccess";
import { OwnerFacade } from "./facades/owner";
import { ProfileFacade } from "./facades/profile";
import { RoutinesFacade } from "./facades/routines";
import { RunsFacade } from "./facades/runs";
import { SkillsFacade } from "./facades/skills";
import { ThreadsFacade } from "./facades/threads";
import { TradeExecutionFacade } from "./facades/tradeExecution";
import { OwnerKernel } from "./kernel/OwnerKernel";

// 门面方法各开 `<facade>.<method>` span（SIG-51）：SDK 的 DO 包裹只看得到 `owner()` 这类门面级 RPC，看不到门面上的操作。
// 门面名 = 下面 BotOwner 上取门面的方法名。
for (const [facade, target] of [
  ["owner", OwnerFacade],
  ["bots", BotsFacade],
  ["threads", ThreadsFacade],
  ["runs", RunsFacade],
  ["profile", ProfileFacade],
  ["channel", ChannelFacade],
  ["modelAccess", ModelAccessFacade],
  ["connectors", ConnectorsFacade],
  ["skills", SkillsFacade],
  ["routines", RoutinesFacade],
  ["executionTarget", ExecutionTargetFacade],
  ["tradeExecution", TradeExecutionFacade],
] as const) {
  instrumentRpcTarget(facade, target);
}

/**
 * 所有者 DO（ADR-0188）：DO 名 = users 的 `user_id`，该所有者的全部 bot / 线程 / Routine / Run / 凭证 / 画像 / 配额 / 审批都在这一个 DO 的
 * SQLite 里。构造期在 `blockConcurrencyWhile` 内跑 schema 迁移（SIGLA-1648 §4）：失败即回滚、抛错、本次不服务，不自动重试。
 *
 * 只做装配与分派（ADR-0327 §5）：
 * - RPC 面每 context 一个方法，回该 context 的 `RpcTarget` 门面（`facades/*.ts`，入参校验后转发），调用方 pipelining 一跳完成：
 *   `stub.connectors().listConnections(identity)`。Workers 不经 RPC 信任客户端给的任何身份——会话由 Worker 验过，门面再核 DO 名。
 * - 存储、各 context 的用例服务与跨 context 编排都在组合根 `OwnerKernel`（装配在 `kernel/wire*.ts`）。
 * - WS 升级（`fetch`，`BotRouter` 校验 ticket）与到点回调（`alarm`，各编排以 `AlarmParticipant` 认领）由 Agents SDK 的 `Lifecycle` 接管。
 *
 * 聊天由各 bot 的 `ThinkChat` 服务，每个用户发起的轮次在 DO 里再复验一次会话（`chatGate`）；模型凭证的明文 key 只在凭证 RPC 与模型调用的
 * 调用栈里存在（SIGLA-1655 / 1656）。硬删 = 删 Think session → 清空 DO 存储（含 alarm），之后本实例不再服务、稍后自重置。
 */
export class BotOwner extends DurableObject<Env> {
  /** 组合根（测试经 `runInDurableObject` 取内部服务时也走它）；不是 RPC 面：Workers RPC 只暴露原型上的方法。 */
  readonly kernel: OwnerKernel;
  readonly lifecycle: Lifecycle;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const kernel = new OwnerKernel(ctx, env);
    this.kernel = kernel;
    void ctx
      .blockConcurrencyWhile(() => Promise.resolve().then(() => kernel.open()))
      // 实例起来后收口驱逐打断的审批（卡在 approved 的 bot 自己结算的卡）：有回读的出结论，不重发（SIGLA-1832）
      .then(() => kernel.approvals.recoverInterrupted())
      // 交易审批的投影：DO 唤醒时对未终结的向执行环境对账（Queue 事件丢了也能收口，ADR-0320 §5）
      .then(() => kernel.execution.reconcile())
      .catch(() => {
        console.error(JSON.stringify({ event: "approval_recovery_failed" }));
      });
    // 节点心跳（SIGLA-2219 §4.2）：执行器发文本 "ping"，平台自动回 "pong"，不唤醒 DO、不计费；聊天连接不发 "ping"，无冲突。
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    // harness 先装：它的 onStart 建表并唤醒有未完成工作的 session（驱逐恢复）。
    this.lifecycle = Lifecycle.install(this)
      .use(kernel.runtime.harness)
      .use(kernel.scheduler.scheduler)
      .use({ onStart: () => kernel.scheduler.retireLegacy() })
      .use({
        onStart: () => {
          void kernel.pushOutbox.resume();
        },
      })
      .use(kernel.router)
      .use(kernel.webSockets);
  }

  /** 所有者生命周期、配额 / 用量、会话撤销。 */
  owner(): OwnerFacade {
    return traceRpcTarget(new OwnerFacade(this.kernel));
  }

  /** Bot 名册与模板实例化。 */
  bots(): BotsFacade {
    return traceRpcTarget(new BotsFacade(this.kernel));
  }

  /** 线程：WS ticket、冷归档。 */
  threads(): ThreadsFacade {
    return traceRpcTarget(new ThreadsFacade(this.kernel));
  }

  /** Run 与审批答复。 */
  runs(): RunsFacade {
    return traceRpcTarget(new RunsFacade(this.kernel));
  }

  /** 所有者画像。 */
  profile(): ProfileFacade {
    return traceRpcTarget(new ProfileFacade(this.kernel));
  }

  /** Channel（Telegram 私聊入站）。 */
  channel(): ChannelFacade {
    return traceRpcTarget(new ChannelFacade(this.kernel));
  }

  /** 模型接入。 */
  modelAccess(): ModelAccessFacade {
    return traceRpcTarget(new ModelAccessFacade(this.kernel));
  }

  /** 外部服务连接。 */
  connectors(): ConnectorsFacade {
    return traceRpcTarget(new ConnectorsFacade(this.kernel));
  }

  /** Skill 库。 */
  skills(): SkillsFacade {
    return traceRpcTarget(new SkillsFacade(this.kernel));
  }

  /** Routine 与 webhook。 */
  routines(): RoutinesFacade {
    return traceRpcTarget(new RoutinesFacade(this.kernel));
  }

  /** 执行端（云电脑 + 桌面节点）。 */
  executionTarget(): ExecutionTargetFacade {
    return traceRpcTarget(new ExecutionTargetFacade(this.kernel));
  }

  /** 交易执行环境投来的事件。 */
  tradeExecution(): TradeExecutionFacade {
    return traceRpcTarget(new TradeExecutionFacade(this.kernel));
  }
}
