import { computerEntitled, type DesktopActionRequest } from "@sigla/execution-target/server";

import {
  readBotAccess,
  readContextThresholds,
  readReadSkillPerRun,
  readRoutineIsolationEnabled,
  readSearchPerDay,
  readToolSearchPerRun,
} from "../../platform/botConfig";
import { serverRpc } from "../../platform/rpcClients";
import { createWebResearchService } from "../../platform/webSearch";
import { botOfConnection } from "../BotRouter";
import { recordPushOutcome } from "../pushes";
import { ThinkAgentRuntime } from "../thinkRuntime";
import type { OwnerKernel } from "./OwnerKernel";

/** Think 适配器的装配（ADR-0327 §6）：运行时只拿到端口，跨 context 的事都回到组合根的编排。 */
export function wireRuntime(k: OwnerKernel): ThinkAgentRuntime {
  const { env } = k;
  return new ThinkAgentRuntime({
    connectorProxy: () => k.connectorProxy,
    db: () => k.db,
    serviceConnectorTool: (request) => k.connectors.runTool(request),
    toolRegistry: () => k.connectors.registry(),
    connectorRunEnded: (runId) => k.connectors.endRun(runId),
    // Channel 流式草稿（SIGLA-2469）：在途回复的文字转给开着草稿的那一轮
    turnStream: (operationId, update) => k.channel.streamed(operationId, update),
    runSettled: (run) => {
      // Channel（SIGLA-2467）：从 Telegram 发起的那一轮，回复发回同一个 topic
      if (run.source === "user") k.background("channel_reply_failed", k.channel.runSettled(run));
      if (run.delivery === null || run.routineId === null) return;
      // webhook Routine 串行队列（SIGLA-2444，ADR-0305 §7）：带来件的 Run 收尾即派该 Routine 的下一封
      k.routineRuns.armNextWebhookDispatch(run.routineId);
      // 结局推送（SIGLA-2446，ADR-0305 §8）：挂到 DO 的事件循环上，判定出错只留痕
      void k.routineRuns.pushWebhookOutcome(run);
    },
    externalWriteTool: (request) => k.connectors.requestWrite(request),
    storage: () => k.ctx.storage,
    modelAccess: () => k.modelAccess,
    allowance: () => k.allowance,
    profile: () => k.profile,
    skills: () => k.skills,
    readSkillPerRun: () => readReadSkillPerRun(env.BOT_CONFIG),
    ownerId: () => k.ownerId(),
    webResearch: () => (k.webResearch ??= createWebResearchService(env, k.metrics)),
    strategyTools: () => k.execution.strategyTools(),
    computer: () => k.computers.computerPort(),
    computerAllowed: () => computerEntitled(k.db.entitlement.get(), new Date()),
    computerAllowanceExhausted: () => k.allowance.computerAllowanceExhausted(),
    archiveStore: () => k.housekeeping.archiveStore(),
    storageFull: () => k.housekeeping.storageFull(),
    desktop: () => ({
      browserTabs: (request: DesktopActionRequest) => k.desktopActions.browserTabs(request),
      browserRead: (request: DesktopActionRequest) => k.desktopActions.browserRead(request),
      browserScreenshot: (request: DesktopActionRequest) =>
        k.desktopActions.browserScreenshot(request),
      browserAct: (request: DesktopActionRequest) => k.desktopActions.browserAct(request),
      listFiles: (request: DesktopActionRequest) => k.desktopActions.listFiles(request),
      readFile: (request: DesktopActionRequest) => k.desktopActions.readFile(request),
      writeFile: (request: DesktopActionRequest) => k.desktopActions.writeFile(request),
      copyToComputer: (request: DesktopActionRequest) => k.desktopActions.copyToComputer(request),
      run: (request: DesktopActionRequest) => k.desktopActions.run(request),
      commandOutput: (request: DesktopActionRequest) => k.desktopActions.commandOutput(request),
      commandStop: (request: DesktopActionRequest) => k.desktopActions.commandStop(request),
      commandList: (request: DesktopActionRequest) => k.desktopActions.commandList(request),
      cancelRun: (runId: string) => k.desktopActions.cancelRun(runId),
      runEnded: (runId: string) => k.desktopActions.runEnded(runId),
    }),
    desktopAllowed: () => k.desktopNodes.view().nodes.some((node) => node.enabled),
    desktopNodes: () => k.desktopNodes.view().nodes,
    routineAutoTrade: (routineId) => k.routines.autoTradeOn(routineId),
    proposeLiveStart: (input) => k.execution.proposeLiveStart(input),
    routineDeploymentApproval: async (approval) => {
      const outcome = await k.pushes
        .routineApproval(approval, "deployment_change")
        .catch(() => "failed" as const);
      recordPushOutcome(k.metrics, outcome, "routine_approval", k.ownerId());
    },
    compactionSummaries: () => k.compactionSummaries,
    contextThresholds: () => readContextThresholds(env.BOT_CONFIG),
    routineIsolation: () => readRoutineIsolationEnabled(env.BOT_CONFIG),
    armCompactionResume: (botId, at) => k.scheduler.compactionResumes.arm(botId, at),
    armThreadIndexBackfill: () => {
      void k.scheduler.threadIndexBackfill.arm(new Date()).catch(() => {
        console.error(
          JSON.stringify({ event: "thread_index_backfill_arm_failed", user_id: k.ownerId() }),
        );
      });
    },
    metrics: () => k.metrics,
    hlMeter: () => k.hlMeter(),
    // 榜单缓存 / 系统账户排除 / 隐私过滤都在 server；bot 只把窗口 / 指标 / 条数递过去（SIGLA-2109）。
    leaderboard: () => ({
      read: (query) => serverRpc(env).readTraderLeaderboard(query),
    }),
    // 读网络 = HL 的 active 委托网络（所有者级：一所有者一把 `sigla-bot`，名下 bot 共用），无委托 = 部署网络。委托在交易执行环境
    // （SIG-88），按它的就绪状态读；执行环境不可达时退回部署网络（读不动钱）。tool 层只拿到网络名，碰不到委托 key 与签名器。
    readNetwork: () => k.execution.readNetwork(),
    threadWatched: (botId) =>
      [...k.webSockets.getConnections()].some(
        (connection) => botOfConnection(connection) === botId,
      ),
    threadChanged: (botId) => {
      void k.threads.pushThread(botId).catch(() => {
        console.error(JSON.stringify({ event: "thread_push_failed", user_id: k.ownerId() }));
      });
    },
    searchPerDay: () => readSearchPerDay(env.BOT_CONFIG),
    toolSearchPerRun: () => readToolSearchPerRun(env.BOT_CONFIG),
    approvals: () => k.approvals,
    // tool 层只拿到「提交意图」这一个口：报价 / 闸 / 审批 / 执行 / 签名都在交易执行环境（ADR-0320 §2，SIG-88），bot 碰不到委托 key
    venueWrite: (name, input, call) => k.execution.venueWrite(name, input, call),
    searchAllowed: async () =>
      k.db.owner.get()?.status === "active" && (await readBotAccess(env.BOT_CONFIG)) === "ok",
    closedConnectors: () => k.connectors.closedConnectors(),
    closedConnectorsNow: () => k.connectors.closedConnectorsNow(),
  });
}
