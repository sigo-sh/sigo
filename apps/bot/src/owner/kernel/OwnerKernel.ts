import type { ThinkChat } from "agents/harness/think";
import { WebSockets } from "agents/websockets";

import { EntitlementSnapshotSchema, type EntitlementSnapshot } from "@sigla/agent-tooling";
import type {
  ApprovalService,
  BotSessionClient,
  CompactionSummaryService,
  OwnerLifecycleService,
  PlatformAllowanceService,
  ProfileService,
  PushService,
  WebResearchService,
} from "@sigla/bot/server";
import type { ConnectorProxy } from "@sigla/connectors/server";
import { migrateNamespaces, resetLegacyStorage, SchemaMigrationError } from "@sigla/do-sqlite";
import type { DesktopActionService, DesktopNodeService } from "@sigla/execution-target/server";
import type { ModelAccessService, ModelCredentialService } from "@sigla/model-access/server";
import type {
  ConditionCheckService,
  ConnectorConditionReader,
  RoutineHost,
  RoutineService,
  WebhookIntakeService,
} from "@sigla/routines/server";
import type { SkillService } from "@sigla/skills/server";

import type { Env } from "../../bindings";
import { HlWeightMeter } from "../../platform/hlInfo";
import { BotMetrics, EgressColo } from "../../platform/metrics";
import { serverRpc } from "../../platform/rpcClients";
import { ApprovalAnswers } from "../approvalAnswers";
import { BotDirectory } from "../botDirectory";
import type { BotRouter } from "../BotRouter";
import type { SessionCheck } from "../chatGate";
import { ComputerBridge } from "../computerBridge";
import { ConnectionSettings } from "../connectionSettings";
import type { ConnectorContentRetention } from "../connectorRetention";
import { connectionTagsOf, nodeOfConnection, type DesktopNodeChannel } from "../desktopNodes";
import { ExecutionBridge } from "../executionBridge";
import { OWNER_MIGRATION_SETS } from "../migrationSets";
import { OwnerAccount } from "../ownerAccount";
import type { OwnerChannel } from "../ownerChannel";
import type { OwnerConnectors } from "../ownerConnectors";
import { OwnerHousekeeping } from "../ownerHousekeeping";
import type { OwnerPurge } from "../ownerPurge";
import { assembleOwnerStores, type OwnerStores } from "../ownerStores";
import type { PushOutbox } from "../pushOutbox";
import { createRoutineScheduler } from "../routineAlarms";
import { createConnectorConditionReader, createRoutineHost } from "../routineHost";
import { RoutineRuns } from "../routineRuns";
import type { SessionConnections } from "../sessionConnections";
import { SkillLibrary } from "../skillLibrary";
import type { SkillThreadCopies } from "../skillThreadCopies";
import type { TemplateInstantiationService } from "../templateInstantiation";
import type { ThinkAgentRuntime } from "../thinkRuntime";
import { ThreadBroadcast } from "../threadBroadcast";
import { wireApprovals } from "./wireApprovals";
import { wireChannel } from "./wireChannel";
import { wireConnectors } from "./wireConnectors";
import { wireDesktopServices } from "./wireDesktop";
import { wireRuntime } from "./wireRuntime";
import { wireServices } from "./wireServices";
import { wireShell } from "./wireShell";

/** 会话验证得到的所有者身份（server `SessionRpc` 的返回值）。 */
export interface OwnerIdentity {
  readonly userId: string;
  readonly masterAddress: string;
  readonly sessionId?: string;
  /** 会话签发端（ADR-0197 §2）：能力表按它判定，不信客户端自报。 */
  readonly client: BotSessionClient;
  /** 会话带来的权益（ADR-0236 决策 13）；缺省 = server 这次没装配上（保留 DO 里上一次的快照）。 */
  readonly entitlement?: EntitlementSnapshot;
}

/**
 * 所有者 DO 的组合根（ADR-0327 §5 / 规则四）：持有本所有者的存储、全部 context 的用例服务与跨 context 编排（`ConnectionSettings` /
 * `RoutineRuns` / `ExecutionBridge` …），装配分散在 `kernel/wire*.ts`。它不是 RPC 面——`BotOwner` 只把各 context 的 `RpcTarget` 门面
 * （`facades/*.ts`）挂出去，门面做入参校验后转发到这里的服务与编排。
 *
 * 服务分两批起：构造期能起的（连接 / Channel / 运行时 / 节点通道…，只拿闭包里的懒引用）与开库后才能起的（`open`，要 `db`）。
 */
export class OwnerKernel {
  readonly ctx: DurableObjectState;
  readonly env: Env;

  // —— 开库后（`open`）——
  db!: OwnerStores;
  credentials!: ModelCredentialService;
  modelAccess!: ModelAccessService;
  allowance!: PlatformAllowanceService;
  /** 压缩的摘要请求与压缩记录（ADR-0242 §8）：模型按接入方式解析、花费记在压缩记录上；何时压缩归压缩编排。 */
  compactionSummaries!: CompactionSummaryService;
  profile!: ProfileService;
  skills!: SkillService;
  routines!: RoutineService;
  templates!: TemplateInstantiationService;
  routineHost!: RoutineHost;
  routineConnectors!: ConnectorConditionReader;
  /** webhook Routine 的入件 / 地址 / 派活（ADR-0305）。 */
  webhooks!: WebhookIntakeService;
  checks!: ConditionCheckService;
  pushes!: PushService;
  owners!: OwnerLifecycleService;
  approvals!: ApprovalService;
  /** 桌面节点（SIGLA-2245，ADR-0262）：接入 / 换 ticket / 收紧 / 巡检的用例。 */
  desktopNodes!: DesktopNodeService;
  /** 桌面动作的编排（SIGLA-2246）：选电脑 / 账本 / 并发 / 确认等待。 */
  desktopActions!: DesktopActionService;

  // —— 构造期 ——
  /** 外部服务 connector（SIGLA-2391）：授权流、连接凭据与 single-flight 刷新、令牌桶。刷新状态只在本实例内存。 */
  readonly connectors: OwnerConnectors;
  /** Channel（ADR-0306，SIGLA-2467）：Telegram 私聊 topic 里的对话。 */
  readonly channel: OwnerChannel;
  /** connector 内容留存（SIGLA-2398）：到期 / 断开的 tool part 换占位。 */
  readonly retention: ConnectorContentRetention;
  /** 硬删 skill 的线程副本清除（ADR-0307 §3.3，SIGLA-2485）。 */
  readonly skillCopies: SkillThreadCopies;
  /** 云电脑连接代理（ADR-0300 §2，SIGLA-2407）：exec 级 id 表只在本实例内存（DO 重启即全部失效，fail-closed）。 */
  readonly connectorProxy: ConnectorProxy;
  /** 节点连接打 `desktop-node` / `node:<id>` tag、不收 Agent 协议帧（SIGLA-2245）；聊天连接照旧。 */
  readonly webSockets = new WebSockets({
    getConnectionTags: (connection) => connectionTagsOf(connection),
    protocol: (connection) => nodeOfConnection(connection) === null,
  });
  readonly desktopNodeChannel: DesktopNodeChannel;
  readonly runtime: ThinkAgentRuntime;
  readonly router: BotRouter;
  /** 已挂上的各 bot `ThinkChat`（按连接懒挂，删 bot 时 dispose）。 */
  readonly chats = new Map<string, ThinkChat>();
  readonly scheduler: ReturnType<typeof createRoutineScheduler>;
  readonly pushOutbox: PushOutbox;
  readonly sessionConnections: SessionConnections;
  readonly purger: OwnerPurge;
  webResearch: WebResearchService | undefined;
  /** 本实例的出口 colo（HL 红线按它分组）与 Analytics Engine 指标写入器（SIGLA-1665）。 */
  readonly egressColo = new EgressColo();
  readonly metrics: BotMetrics;

  // —— 跨 context 编排（只持有 kernel，方法体里现取服务）——
  readonly account = new OwnerAccount(this);
  readonly bots = new BotDirectory(this);
  readonly connections = new ConnectionSettings(this);
  readonly threads = new ThreadBroadcast(this);
  readonly approvalAnswers = new ApprovalAnswers(this);
  readonly computers = new ComputerBridge(this);
  readonly skillLibrary = new SkillLibrary(this);
  readonly routineRuns = new RoutineRuns(this);
  readonly execution = new ExecutionBridge(this);
  readonly housekeeping = new OwnerHousekeeping(this);

  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
    this.metrics = new BotMetrics(
      env.BOT_METRICS,
      () => this.ownerId(),
      () => this.egressColo.current(),
    );
    const connectors = wireConnectors(this);
    this.connectors = connectors.connectors;
    this.skillCopies = connectors.skillCopies;
    this.retention = connectors.retention;
    this.connectorProxy = connectors.connectorProxy;
    this.channel = wireChannel(this);
    this.runtime = wireRuntime(this);
    // 到点回调由各编排声明（AlarmParticipant，ADR-0327 §5）：同一个 Agents SDK Scheduler 持有 DO alarm
    this.scheduler = createRoutineScheduler([
      this.routineRuns.alarms,
      this.housekeeping.alarms,
      this.approvalAnswers.alarms,
      this.computers.alarms,
      {
        callbacks: { resumeCompaction: (payload) => this.runtime.resumeCompaction(payload.botId) },
      },
      { callbacks: { drainPushOutbox: () => this.pushOutbox.drain() } },
    ]);
    const shell = wireShell(this);
    this.pushOutbox = shell.pushOutbox;
    this.sessionConnections = shell.sessionConnections;
    this.purger = shell.purger;
    this.desktopNodeChannel = shell.desktopNodeChannel;
    this.router = shell.router;
  }

  /** 开库（`blockConcurrencyWhile` 内）：迁移失败即抛、本次不服务（SIGLA-1648 §4）。 */
  async open(): Promise<void> {
    try {
      // 旧版单序列 schema（v1–v81）的库整库清空后从头迁（ADR-0327 §4，无存量用户）。TODO(SIG-93 testnet 验收 + mainnet 首发都跑过后删)：删这条分支。
      if (await resetLegacyStorage(this.ctx.storage)) {
        console.warn(
          JSON.stringify({
            event: "owner_storage_reset_legacy_schema",
            user_id: this.ctx.id.name ?? null,
          }),
        );
      }
      migrateNamespaces(this.ctx.storage, OWNER_MIGRATION_SETS, () => new Date());
      this.db = assembleOwnerStores(this.ctx.storage);
      this.routineHost = createRoutineHost(this.db);
      this.routineConnectors = createConnectorConditionReader(this.db);
      wireServices(this);
      this.approvals = wireApprovals(this);
      wireDesktopServices(this);
    } catch (error) {
      if (error instanceof SchemaMigrationError) {
        // 运营日志不含用户内容 / 地址（SIGLA-1646）。
        console.error(
          JSON.stringify({
            event: "schema_migration_failed",
            namespace: error.namespace,
            version: error.version,
          }),
        );
      }
      throw error;
    }
  }

  /** DO 名 = 所有者键；WS 进来的请求只有 DO 名可信。 */
  ownerId(): string {
    const name = this.ctx.id.name ?? this.db.owner.get()?.userId;
    if (name === undefined) throw new Error("owner durable object has no name");
    return name;
  }

  /** 门面的入参校验：已硬删即拒、DO 名对得上会话身份，首次写 / 更新 owner 行并缓存权益快照。 */
  ensureOwner(identity: OwnerIdentity) {
    this.purger.refuseIfPurged();
    // DO 名就是所有者键；对不上 = Worker 路由写错了，宁可炸。
    if (this.ctx.id.name !== undefined && this.ctx.id.name !== identity.userId) {
      throw new Error("owner identity does not match durable object name");
    }
    const owner = this.db.owner.ensure(identity);
    this.recordEntitlement(identity.entitlement);
    return owner;
  }

  /** 不走会话的公开回调（OAuth / Telegram / Picker）：DO 名对得上回调里的所有者、且所有者行在。 */
  ownsCallback(ownerId: string): boolean {
    return this.ctx.id.name === ownerId && this.db.owner.get() !== null;
  }

  /** 所有者活跃（Channel 入站只在活跃时受理）。 */
  ownerActive(): boolean {
    return this.db.owner.get()?.status === "active";
  }

  /**
   * 缓存会话带来的权益快照（ADR-0239 §6）：Routine 没有会话，每日额度与高档路由读这份。会话没带（server 读 BILLING_DB 失败）或
   * 形状不对 → 不动上一次的快照。
   */
  recordEntitlement(entitlement: unknown): void {
    if (entitlement === undefined) return;
    const parsed = EntitlementSnapshotSchema.safeParse(entitlement);
    if (!parsed.success) {
      console.error(JSON.stringify({ event: "entitlement_snapshot_invalid" }));
      return;
    }
    this.allowance.recordEntitlement(parsed.data);
  }

  /** 聊天的每个用户轮次复验会话：失效 / 不是本所有者 → invalid；server 不可达 → unavailable。 */
  async verifySession(token: string): Promise<SessionCheck> {
    try {
      const session = await serverRpc(this.env).verifySession(token);
      if (session === null || session.userId !== this.ownerId()) return "invalid";
      // 聊天每轮都复验会话：顺手刷新权益快照（升级后下一条消息即按新档位路由）。
      this.recordEntitlement(session.entitlement);
      return "valid";
    } catch {
      console.error(JSON.stringify({ event: "session_rpc_failed", scope: "chat" }));
      return "unavailable";
    }
  }

  /** 本次检查 / tool 调用的 HL 计量器：每个上游请求记一条 `hl_request`（先确认出口 colo，指标才分得了组）。 */
  async hlMeter(): Promise<HlWeightMeter> {
    await this.egressColo.probe();
    return new HlWeightMeter((request) => this.metrics.hlRequest(request));
  }

  /** 挂到 DO 事件循环上的后台任务：失败只留一条结构化日志（不含内容）。 */
  background(event: string, work: Promise<unknown>, level: "warn" | "error" = "error"): void {
    this.ctx.waitUntil(
      work.then(
        () => undefined,
        () => {
          const line = JSON.stringify({ event, user_id: this.ownerId() });
          if (level === "warn") console.warn(line);
          else console.error(line);
        },
      ),
    );
  }
}
