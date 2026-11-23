import { STRATEGY_DEPLOYMENT_TOOL_NAMES } from "@sigla/agent-tooling";
import {
  approvalBotId,
  ApprovalService,
  PROFILE_TOOL_NAMES,
  type Approval,
} from "@sigla/bot/server";
import {
  applyConnectionGrantProposal,
  externalWriteFactsOf,
  GMAIL_CONNECTOR,
  GMAIL_WRITE_TOOL_NAMES,
  GOOGLE_CALENDAR_CONNECTOR,
  GOOGLE_CALENDAR_WRITE_TOOL_NAMES,
  GOOGLE_DRIVE_CONNECTOR,
  GOOGLE_DRIVE_WRITE_TOOL_NAMES,
  isCustomMcpToolName,
  NOTION_CONNECTOR,
  NOTION_WRITE_TOOL_NAMES,
  PROPOSE_CONNECTION_GRANT_TOOL,
  TELEGRAM_CONNECTOR,
  TELEGRAM_WRITE_TOOL_NAMES,
  type ExternalWriteIntent,
} from "@sigla/connectors/server";
import { SAVE_SKILL_TOOL } from "@sigla/skills/server";
import { START_LIVE_DEPLOYMENT_ACTION } from "@sigla/trade-execution/server";

import { ownerApprovalKindSpecs } from "../approvalKindSpecs";
import type { OwnerKernel } from "./OwnerKernel";

/** 清单声明了卡上可编辑字段的对外写 tool（ADR-0290 §6）：带修改批准只认它们。 */
const EDITABLE_EXTERNAL_WRITE_TOOLS = [
  ...GOOGLE_CALENDAR_CONNECTOR.tools,
  ...GOOGLE_DRIVE_CONNECTOR.tools,
  ...NOTION_CONNECTOR.tools,
  ...TELEGRAM_CONNECTOR.tools,
  ...GMAIL_CONNECTOR.tools,
]
  .filter((tool) => (externalWriteFactsOf(tool.facts)?.editableFields ?? []).length > 0)
  .map((tool) => tool.name);

/** 对外写（SIGLA-2394）的全部官方 tool 名。 */
const EXTERNAL_WRITE_TOOL_NAMES = [
  ...GOOGLE_CALENDAR_WRITE_TOOL_NAMES,
  ...GOOGLE_DRIVE_WRITE_TOOL_NAMES,
  ...NOTION_WRITE_TOOL_NAMES,
  ...TELEGRAM_WRITE_TOOL_NAMES,
  ...GMAIL_WRITE_TOOL_NAMES,
];

/**
 * 审批用例（SIGLA-1831，ADR-0218 §3 / ADR-0321）：各能力按种类登记执行器与回读器，批准后执行那份已存的意图（表单同一个用例服务 + 当下的
 * 生效上限）；`ok` = 做成了，否则回执记 failed + 原因。
 */
export function wireApprovals(k: OwnerKernel): ApprovalService {
  const { db } = k;
  const executeExternalWrite = (approval: Approval, edit?: unknown) =>
    k.connectors.executeWrite(approval, edit as ExternalWriteIntent | undefined);
  const recoverExternalWrite = (approval: Approval) =>
    k.connectors.externalWrites.recover(approval);
  return new ApprovalService({
    repository: db.approvals,
    deadlines: k.scheduler.approvalDeadlines,
    // 带修改批准只认 Routine 提案（SIGLA-1841）与清单声明了可编辑字段的对外写（SIGLA-2394，ADR-0290 §6）
    // bot 自写 skill 的卡（SIGLA-2490）：不支持带修改批准，「edit」只用来带所有者在卡上补的目录描述（库状态），意图原样
    // 结算端按种类声明（ADR-0321）：资金写与开实盘只能在手机上批准（SIGLA-2056）；strategy 收到批准端后再核一遍
    specs: ownerApprovalKindSpecs({
      editableActions: ["propose_routine", ...EDITABLE_EXTERNAL_WRITE_TOOLS, SAVE_SKILL_TOOL],
    }),
    executors: {
      // 画像（SIGLA-2022）：当场放行与确认卡批准走同一个执行；当场放行的记 `bot_auto`
      ...Object.fromEntries(
        PROFILE_TOOL_NAMES.map((name) => [
          name,
          (approval: Approval) => {
            const result = k.profile.applyBotWrite(approval);
            return Promise.resolve({ ok: result.ok, result });
          },
        ]),
      ),
      // bot 自写 skill（SIGLA-2489，ADR-0307 §8）：当场放行与确认卡批准走同一个执行；写入者 = 该 bot（显示名快照 + Run + 线程），
      // 派生自 = 该 Run 已加载的全部 skill 版本；卡上补的目录描述（SIGLA-2490）随 edit 载荷进来
      [SAVE_SKILL_TOOL]: async (approval, edit) => {
        const bot = db.bots.get(approval.botId ?? "");
        if (bot === null) throw new Error("bot no longer exists");
        const run = approval.sourceRunId === null ? null : db.runs.get(approval.sourceRunId);
        const result = await k.skills.applyBotWrite(approval, {
          actor: {
            botId: bot.botId,
            botName: bot.name,
            runId: run?.runId ?? null,
            threadId: bot.sessionName,
          },
          derivedFrom: run?.loadedSkills ?? [],
          ...skillCatalogDescriptionOf(edit),
        });
        return { ok: result.ok, result };
      },
      propose_routine: async (approval, edit) => {
        const limits = await k.routineRuns.limits();
        // 「Edit first」带修改批准（SIGLA-1841）：落库的是用户改过的那份，不是模型提的原意图
        const result =
          edit === undefined
            ? await k.routines.applyProposal(
                approvalBotId(approval),
                approval.intent,
                limits,
                approval,
              )
            : await k.routines.applyEditedProposal(approvalBotId(approval), edit, limits, approval);
        return { ok: result.ok, result };
      },
      // 对话里改 Routine（SIGLA-2018）：只写 task / 触发器，自动下单原样不动
      propose_routine_update: async (approval) => {
        const result = await k.routines.applyUpdateProposal(
          approvalBotId(approval),
          approval.intent,
          await k.routineRuns.limits(),
          approval,
        );
        return { ok: result.ok, result };
      },
      // 提议升连接授予（SIGLA-2396）：批准端已补好写 scope（缺的话 answerApproval 不结算、先回需补授权）
      [PROPOSE_CONNECTION_GRANT_TOOL]: (approval) =>
        Promise.resolve(applyConnectionGrantProposal(k.connections.grantDeps(), approval)),
      // 对外写（SIGLA-2394）：执行存下的意图（带修改批准时 `edit` = 改之前的意图，只给审计用）
      ...Object.fromEntries(EXTERNAL_WRITE_TOOL_NAMES.map((name) => [name, executeExternalWrite])),
      // 部署管理（模拟 SIGLA-1880、实盘 SIGLA-2056）：经 strategy Worker 执行那份已存的意图，带上谁批准的（开实盘只认手机）；
      // 驱逐打断的没有回读，按 interrupted 收口
      // 开实盘不在这里：它的审批归交易执行环境，批准后由 `ExecutionBridge.settleLiveStart` 消费 `approval.changed` 执行（SIG-90）
      ...Object.fromEntries(
        STRATEGY_DEPLOYMENT_TOOL_NAMES.filter((name) => name !== START_LIVE_DEPLOYMENT_ACTION).map(
          (name) => [
            name,
            (approval: Approval) =>
              k.execution.strategyTools().executeDeploymentChange(name, approval.intent, {
                ownerId: k.ownerId(),
                bot: k.execution.strategyCallerOfApproval(approval),
              }),
          ],
        ),
      ),
    },
    // 驱逐打断的对外写：执行账本 `submitted` 没结论的收成 unresolved，永不重发（ADR-0290 §5；venue 写的回读归交易执行环境，SIG-88）
    recoverers: Object.fromEntries(
      EXTERNAL_WRITE_TOOL_NAMES.map((name) => [name, recoverExternalWrite]),
    ),
    // 所有者自加 MCP（SIGLA-2405）：tool 名是动态合成的，同走对外写管线的执行 / 回读
    dynamicExecutor: (action) => (isCustomMcpToolName(action) ? executeExternalWrite : undefined),
    dynamicRecoverer: (action) => (isCustomMcpToolName(action) ? recoverExternalWrite : undefined),
    lastMessageId: async (botId) => {
      const bot = db.bots.get(botId);
      return bot === null ? null : ((await k.threads.transcriptOf(bot)).at(-1)?.id ?? null);
    },
    onResolved: (approval) => k.approvalAnswers.resolved(approval),
    now: () => new Date(),
  });
}

/** 确认卡批准时带来的目录描述（`answerApproval` 已规范化，SIGLA-2490）；没带 → 空。 */
function skillCatalogDescriptionOf(edit: unknown): { readonly catalogDescription?: string } {
  if (typeof edit !== "object" || edit === null || !("catalogDescription" in edit)) return {};
  const { catalogDescription } = edit;
  return typeof catalogDescription === "string" ? { catalogDescription } : {};
}
