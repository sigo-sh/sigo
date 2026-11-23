import type { ThinkHarnessOptions } from "agents/harness/think";
import type { ModelMessage } from "ai";

import type { ContextThresholdsConfig } from "@sigla/agent-harness";
import type {
  CommonToolErrorCode,
  RunSource,
  SkillInContext,
  StrategyDeploymentCard,
  TaintSource,
  ToolNetwork,
  ToolRegistry,
  WebToolErrorCode,
} from "@sigla/agent-tooling";
import type {
  Approval,
  ApprovalService,
  ArchiveStore,
  Bot,
  CompactionSummaryService,
  PlatformAllowanceService,
  ProfileService,
  Run,
  WebResearchService,
} from "@sigla/bot/server";
import type {
  ConnectorProxyBinding,
  ConnectorProxyLease,
  ContentProvenance,
  ServiceToolResult,
} from "@sigla/connectors/server";
import type {
  ComputerEditFileRequest,
  ComputerEditFileResult,
  ComputerExecRequest,
  ComputerExecResult,
  ComputerExportArtifactRequest,
  ComputerExportArtifactResult,
  ComputerReadFileRequest,
  ComputerReadFileResult,
  ComputerWriteFileRequest,
  ComputerWriteFileResult,
  DesktopActionRequest,
  DesktopDispatchOutcome,
  DesktopNodeView,
} from "@sigla/execution-target/server";
import type { ModelAccessService } from "@sigla/model-access/server";
import type { SkillBotWriteRejection, SkillService } from "@sigla/skills/server";
import type { StrategyToolService } from "@sigla/strategy/server";
import type {
  AgentWriteOutcome,
  HL_ADJUST_ISOLATED_MARGIN_TOOL,
  HL_CANCEL_ORDERS_TOOL,
  HL_CLOSE_POSITION_TOOL,
  HL_MODIFY_ORDER_TOOL,
  HL_PLACE_ORDER_TOOL,
  HL_PLACE_ORDERS_TOOL,
  HL_PLACE_TWAP_TOOL,
  HL_SET_LEVERAGE_TOOL,
  HL_SET_POSITION_TPSL_TOOL,
  HlLeaderboardReader,
} from "@sigla/trade-execution/server";

import type { HlWeightMeter } from "../../platform/hlInfo";
import type { BotMetrics } from "../../platform/metrics";
import type { OwnerStores } from "../ownerStores";
import type { AgentWriteCall } from "../write/agentWriteOrigin";

// Think adapter 的装配依赖（组合根 `kernel/wireRuntime.ts` 注入）与各模块共用的类型。

/** 一个 tool 的执行入口：分派到各能力的用例服务（HlReadService / WebResearchService / Profile / Routine / Strategy …）。 */
export type ToolExecutor = (
  input: unknown,
  call: {
    readonly session: string;
    readonly toolCallId: string;
    /** 本轮被取消（用户 Stop）：云电脑 tool 据此立刻杀掉这条 Run 的进程（SIGLA-2205）。 */
    readonly abortSignal?: AbortSignal;
    /** 这一步发给模型的上下文（AI SDK 的 tool 执行选项）：对外写的惰性内容检查据此取所有者消息与 tool 结果（SIGLA-2395）。 */
    readonly messages?: readonly ModelMessage[];
  },
) => unknown;

/** 一次 tool 调用的错误码：网页类 tool 的结构化失败 / venue 读 tool 的结构化失败（公共码 + venue 追加码，ADR-0219 §5）。 */
export type ToolErrorCode =
  WebToolErrorCode | ConnectorToolErrorCode | SkillBotWriteRejection | "not_allowed";

/** venue 错误码 = 公共码 + venue 自己追加的码（开放集合，落库前已由用例层归一）。 */
export type ConnectorToolErrorCode = CommonToolErrorCode | (string & {});

/** venue 写 tool（各有一个写服务，tool 层只提交意图）。 */
export type HlVenueWriteToolName =
  | typeof HL_PLACE_ORDER_TOOL
  | typeof HL_CLOSE_POSITION_TOOL
  | typeof HL_CANCEL_ORDERS_TOOL
  | typeof HL_MODIFY_ORDER_TOOL
  | typeof HL_SET_POSITION_TPSL_TOOL
  | typeof HL_PLACE_TWAP_TOOL
  | typeof HL_PLACE_ORDERS_TOOL
  | typeof HL_ADJUST_ISOLATED_MARGIN_TOOL
  | typeof HL_SET_LEVERAGE_TOOL;
export interface ThinkRuntimeDeps {
  /** 这条 Routine 此刻在执行环境里开着「允许自动下单」吗（SIG-91；读不到按没开）。 */
  readonly routineAutoTrade: (routineId: string) => Promise<boolean>;
  /** 所有者 DO 构造期在 `blockConcurrencyWhile` 里才打开库，故按需取。 */
  readonly db: () => OwnerStores;
  /**
   * 外部服务 connector 的读 tool（SIGLA-2391，ADR-0288 §6 §7）：在所有者 DO 内选连接、经该连接的 `ConnectorHttp` 调厂商 API。凭据只在
   * 那一层，tool 层拿到的只有结果。
   */
  readonly serviceConnectorTool: (request: {
    readonly botId: string;
    readonly name: string;
    readonly input: unknown;
    /** Run 来源：Routine 撞上待重新授权的连接要推送所有者（ADR-0289 §7，SIGLA-2393）。 */
    readonly source: RunSource;
    /** 留存出处账与每日上限按 tool 调用记（SIGLA-2398）。 */
    readonly toolCallId: string;
    /** 所在 Run：远端 MCP 会话按 Run 复用（SIGLA-2399）。 */
    readonly runId: string | null;
    readonly signal?: AbortSignal;
    /** 仅自加 MCP（SIGLA-2405）：参数闸的输入。 */
    readonly taintSources?: readonly TaintSource[];
    /** 仅自加 MCP：参数闸转确认卡时的在场 skill（ADR-0307 §6.3）。 */
    readonly skillsInContext?: readonly SkillInContext[];
    readonly provenance?: ContentProvenance;
    readonly presetModel?: boolean;
  }) => Promise<ServiceToolResult>;
  /**
   * 本所有者的注册表（SIGLA-2405）：内置包 + 官方目录 + 所有者自加 MCP 的合成清单。可见集、tool 定义、执行入口都按它；DO 构造期的执行表
   * 对照仍按静态注册表（自加 MCP 的执行器是动态的）。
   */
  readonly toolRegistry: () => ToolRegistry;
  /** Run 结束：关掉它开的远端 MCP 会话（ADR-0288 §10）。 */
  readonly connectorRunEnded: (runId: string) => Promise<void>;
  /** Run 收尾（落库之后，SIGLA-2444）：webhook Routine 的串行队列据此派下一封。只在本次真把 running 改成终态时调一次。 */
  readonly runSettled?: (run: Run) => void;
  /**
   * 在途回复的流式文本（Channel 草稿，SIGLA-2469）：`persisted` = 这一轮 assistant 消息落盘（每一步、原地更新）时的全文，`delta` = 之后
   * 本次模型调用流出的增量（Think 的 `chunk` 事件，续写落盘那份）。按 operation id（= Run id）投递，不查库；回调里抛错只留痕。
   */
  readonly turnStream?: (
    operationId: string,
    update: { readonly kind: "persisted" | "delta"; readonly text: string },
  ) => void;
  /**
   * 外部服务 connector 的对外写 tool（SIGLA-2394，ADR-0290 §5）：建 `external_write` 确认卡（或作为结果回给模型的失败），不直接执行。
   */
  readonly externalWriteTool: (request: {
    readonly botId: string;
    readonly name: string;
    readonly input: unknown;
    readonly runId: string | null;
    readonly source: RunSource;
    readonly toolCallId: string;
    readonly taintSources: readonly TaintSource[];
    /** 在场 skill（ADR-0307 §6.3）：harness 算出，随确认卡落库。 */
    readonly skillsInContext: readonly SkillInContext[];
    readonly presetModel: boolean;
    readonly provenance: ContentProvenance;
    readonly signal?: AbortSignal;
  }) => Promise<{ readonly output: unknown; readonly errorCode: string | null }>;
  /** 所有者 DO 的存储：冷归档搬家删 Think 私有表行、写位置索引，要同一个 `transactionSync`。 */
  readonly storage: () => DurableObjectStorage;
  /** 冷归档正文（ADR-0328）：每代一个 R2 对象。 */
  readonly archiveStore: () => ArchiveStore;
  /**
   * 所有者存储越过硬上限（ADR-0328 §4）：越线时不受理新 Run（`owner_storage_full`）、云电脑 / 桌面命令不执行。判定本身（读 KV、
   * `sql.databaseSize`、越线推送与强制搬家）归 `BotOwner`。
   */
  readonly storageFull: () => Promise<boolean>;
  /** 模型接入（ADR-0239）：每次模型调用前现解析（BYOK 凭证 / 托管路由 + 额度预检），调用结束按花费扣托管额度。 */
  readonly modelAccess: () => ModelAccessService;
  /** 提交闸（平台额度 / 熔断 / BYOK 凭证）与额度账本：核心的平台额度服务。 */
  readonly allowance: () => PlatformAllowanceService;
  readonly profile: () => ProfileService;
  /** Skill 库（ADR-0307）：目录快照与 `read_skill`。 */
  readonly skills: () => SkillService;
  /** 每 Run 的 `read_skill` 次数上限：KV `quota.readSkillPerRun`，缺省 6（ADR-0307 §4.2）。 */
  readonly readSkillPerRun: () => Promise<number>;
  readonly ownerId: () => string;
  /** 网页检索 + 抓取（SIGLA-1659）：Exa 主、Tavily 备，key 只在 apps/bot 的 secret。 */
  readonly webResearch: () => WebResearchService;
  /** 今日检索（含抓取）上限：KV `quota.searchPerDay`，缺省 30。 */
  readonly searchPerDay: () => Promise<number>;
  /** 每 Run 的 `tool_search` 次数上限：KV `quota.toolSearchPerRun`，缺省 5（ADR-0294 §5）。 */
  readonly toolSearchPerRun: () => Promise<number>;
  /** propose 类 tool 调用即建审批（SIGLA-1831）；批准后的执行在 `BotOwner` 装配的执行表里，不经模型轮次。 */
  readonly approvals: () => ApprovalService;
  /**
   * venue 写 tool（`hl__place_order` …）只能提交写意图（ADR-0320 §2，SIG-88）：经交易执行环境报价 / 过闸 / 建审批或闸内执行，bot 碰不到
   * 委托 key 与签名器。`call` 是 harness 在调用那一刻知道的事（模型入参碰不到）。
   */
  readonly venueWrite: (
    name: HlVenueWriteToolName,
    input: unknown,
    call: AgentWriteCall & { readonly account: string },
  ) => Promise<AgentWriteOutcome>;
  /** 此刻能否检索：所有者活跃 ∧ 平台未暂停（KV 读失败 fail-closed，SIGLA-1664）。 */
  readonly searchAllowed: () => Promise<boolean>;
  /**
   * 发布闸关着的 connector（SIGLA-2402，ADR-0291 §3.6）：`closedConnectors` 现读 KV（逐 step），`closedConnectorsNow` 是最近一次读到的
   *（同步的系统提示 / tool 登记用；没读过前按全部带闸 connector 关着）。
   */
  readonly closedConnectors: () => Promise<ReadonlySet<string>>;
  readonly closedConnectorsNow: () => ReadonlySet<string>;
  /**
   * 策略脚本 tool（SIGLA-1876，ADR-0231）：经 strategy Worker 的 `StrategyRpc`（service binding）代所有者执行；存版本 / 跑回测
   * 借用 read，不建审批。
   */
  readonly strategyTools: () => StrategyToolService;
  /**
   * 云电脑（SIGLA-2196，ADR-0254 §2）：所有者的 `BotComputer` DO 经 RPC 执行 `computer__*`；结果已截断、nonce 包装，恒污染。
   * 账户上下文由 `BotOwner` 补（SIGLA-2198）。
   */
  readonly computer: () => {
    exec(request: Omit<ComputerExecRequest, "account">): Promise<ComputerExecResult>;
    readFile(request: Omit<ComputerReadFileRequest, "account">): Promise<ComputerReadFileResult>;
    writeFile(request: Omit<ComputerWriteFileRequest, "account">): Promise<ComputerWriteFileResult>;
    editFile(request: Omit<ComputerEditFileRequest, "account">): Promise<ComputerEditFileResult>;
    /** 产物导出（SIGLA-2203）：字节进 R2、行落 `computer_artifacts`，回卡片字段。 */
    exportArtifact(
      request: Omit<ComputerExportArtifactRequest, "account" | "maxBytes">,
    ): Promise<ComputerExportArtifactResult>;
    /** Run 收尾：不再算在用（入待机的前提之一，ADR-0254 §3，SIGLA-2199）。 */
    runEnded(runId: string): Promise<void>;
  };
  /**
   * 云电脑连接代理（ADR-0300 §2，SIGLA-2407）：每次 `computer__exec` 开一个 exec 级 id（作为 `SIGLA_EXEC_ID` 注入），exec 结束即关、
   * 拿回本次经 `sigla connectors` 读过的连接汇总与污染来源。
   */
  readonly connectorProxy: () => {
    open(binding: ConnectorProxyBinding): ConnectorProxyLease;
  };
  /** 所有者此刻有没有云电脑权益（`bot.computer`，ADR-0257 §5）：决定 `computer` 包是否可见。 */
  readonly computerAllowed: () => boolean;
  /**
   * 桌面节点（SIGLA-2246，ADR-0261 §5）：`desktop__*` 经所有者 DO 的 `DesktopActionService` 下发到用户的电脑并等结果。
   * 可见性 = 至少一台电脑开着「允许 Bot 使用这台电脑」。
   */
  readonly desktop: () => {
    browserTabs(request: DesktopActionRequest): Promise<DesktopDispatchOutcome>;
    browserRead(request: DesktopActionRequest): Promise<DesktopDispatchOutcome>;
    browserScreenshot(request: DesktopActionRequest): Promise<DesktopDispatchOutcome>;
    browserAct(request: DesktopActionRequest): Promise<DesktopDispatchOutcome>;
    listFiles(request: DesktopActionRequest): Promise<DesktopDispatchOutcome>;
    readFile(request: DesktopActionRequest): Promise<DesktopDispatchOutcome>;
    writeFile(request: DesktopActionRequest): Promise<DesktopDispatchOutcome>;
    /** 本机文件落到云电脑（SIGLA-2257）：另需 `bot.computer` 权益。 */
    copyToComputer(request: DesktopActionRequest): Promise<DesktopDispatchOutcome>;
    run(request: DesktopActionRequest): Promise<DesktopDispatchOutcome>;
    /** 后台命令三件（SIGLA-2256）：读输出 / 停止 / 列表，只看本 bot 起的。 */
    commandOutput(request: DesktopActionRequest): Promise<DesktopDispatchOutcome>;
    commandStop(request: DesktopActionRequest): Promise<DesktopDispatchOutcome>;
    commandList(request: DesktopActionRequest): Promise<DesktopDispatchOutcome>;
    /** 用户点 Stop：让这台电脑停掉该 Run 还在跑的调用（前台命令整组回收，规格 §5.4）。 */
    cancelRun(runId: string): Promise<void>;
    /** Run 收尾：通知它下发到过的电脑关掉为它新开的标签，并停掉还在跑的前台命令（规格 §5.1 / §5.4）。 */
    runEnded(runId: string): Promise<void>;
  };
  readonly desktopAllowed: () => boolean;
  /**
   * 执行端列表（SIGLA-2259）：Routine 来源的 `desktop__*` 可见性按这条 Routine 绑定的那一台现算（绑定了 X ∧ X 开着开关）。
   */
  readonly desktopNodes: () => readonly DesktopNodeView[];
  /**
   * 云电脑调用前的平台额度预检（ADR-0255 §3）：可用 ≤ 0 → `computer_allowance_exhausted`、命令不执行、不碰机器。托管与 BYOK 同一个池；
   * 托管 Run 随后在下一次模型调用前按 ADR-0239 §4 停，BYOK Run 照常继续。
   */
  readonly computerAllowanceExhausted: () => Promise<boolean>;
  /**
   * Routine 来源的模拟部署变更建了确认卡（SIGLA-1880）：推送一条定位到该 Run 线程消息的通知（同 Routine 下单转人审，SIGLA-1835）。
   * 推送失败只记指标，不影响建卡。
   */
  readonly routineDeploymentApproval: (approval: Approval) => Promise<void>;
  /**
   * 开实盘提议（SIG-90）：在交易执行环境建 `live_deployment` 审批（只认手机批准），回 bot 侧的投影；执行环境不可达 / 不收 → null。
   * 批准后的开部署由 `BotOwner` 消费 `approval.changed` 完成，不经模型轮次。
   */
  readonly proposeLiveStart: (input: {
    readonly botId: string;
    readonly intent: unknown;
    readonly card: StrategyDeploymentCard;
    readonly live: { readonly coin: string; readonly versionId: string };
    readonly sourceRunId: string | null;
    readonly sourceToolCallId: string;
    readonly taintSources: readonly TaintSource[];
    readonly skillsInContext: readonly SkillInContext[];
  }) => Promise<{ readonly approval: Approval; readonly duplicate: boolean } | null>;
  /** 压缩的摘要请求（ADR-0242 §8）：模型按接入方式解析、花费记在压缩记录上。 */
  readonly compactionSummaries: () => CompactionSummaryService;
  /** 上下文阈值（KV `BOT_CONFIG.contextBudget` 覆盖代码缺省，ADR-0242 §6）。 */
  readonly contextThresholds: () => Promise<ContextThresholdsConfig>;
  /** Routine 不受聊天污染牵连的上线开关（KV `BOT_CONFIG.features.routineIsolation`，缺省关，ADR-0242 §11）。 */
  readonly routineIsolation: () => Promise<boolean>;
  /** 后台压缩待办的续跑兜底：到点回调 `resumeCompaction`（DO 被驱逐时内存里的任务没了）。 */
  readonly armCompactionResume: (botId: string, at: Date) => Promise<void>;
  /** 排回读索引的后台回填（SIGLA-2019）：不等结果，失败由实现方留痕。 */
  readonly armThreadIndexBackfill: () => void;
  /** 运营指标（SIGLA-1665）：Run 收尾记 `run_finished`。 */
  readonly metrics: () => BotMetrics;
  /** 每次 HL 读 tool 调用一个 HL 计量器（每个上游请求记 `hl_request`）。 */
  readonly hlMeter: () => Promise<HlWeightMeter>;
  /** Leaderboard 读（SIGLA-2109）：经 server 的 service binding 读榜单缓存与 Sigla 身份，不碰 USER_DB。 */
  readonly leaderboard: () => HlLeaderboardReader;
  /** 该 bot 的 venue 读网络：active 委托授权的网络，无委托 = 部署 Worker 的网络（spec §6，SIGLA-1821）。 */
  readonly readNetwork: (bot: Bot) => Promise<ToolNetwork>;
  /** 此刻有没有客户端连着该 bot 的线程：连着时到达的回复直接算已读（SIGLA-1674）。 */
  readonly threadWatched: (botId: string) => boolean;
  /** Run 收尾改了线程上的 Run 摘要（版本号已 bump）：给在连的新协议客户端推增量（SIGLA-1896）。 */
  readonly threadChanged: (botId: string) => void;
}

/** Think 公开的 Session 句柄（`configureSession` 交出）：分页读 `history({ leafId, newestFirst })`。 */
export type SessionHandle = Parameters<NonNullable<ThinkHarnessOptions["configureSession"]>>[0];
