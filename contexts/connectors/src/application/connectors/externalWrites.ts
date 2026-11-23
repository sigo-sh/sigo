import {
  ConnectorToolError,
  hasArtifactAttachments,
  taintsContext,
  type ConnectorManifest,
  type RunSource,
  type SkillInContext,
  type TaintSource,
  type ToolContract,
} from "@sigla/agent-tooling";
import { isRecord } from "@sigla/shared-kernel/server";

import { scopesCover, type Connection } from "../../domain/connections/connection";
import type { ConnectionGrantChange } from "../../domain/connections/connectionAudit";
import type { ConnectionGrantPermissionCardWire } from "../../domain/connections/connectionCards";
import type { AutoOwnWriteLimits } from "../../domain/connectors/connectorConfig";
import { isCustomMcpToolName } from "../../domain/connectors/custom-mcp/customMcp";
import { mcpArgsGate } from "../../domain/connectors/custom-mcp/customMcpManifest";
import type {
  ExternalWriteFailure,
  ExternalWriteIntent,
  ExternalWriteResult,
  ExternalWriteWarnings,
} from "../../domain/connectors/externalWrite";
import {
  externalWriteGate,
  type ExternalWriteGateResult,
  type OwnWriteAutoInput,
} from "../../domain/connectors/externalWriteGate";
import { isGmailWriteTool } from "../../domain/connectors/gmail/gmailTools";
import { isGoogleCalendarWriteTool } from "../../domain/connectors/google-calendar/googleCalendarTools";
import { isGoogleDriveWriteTool } from "../../domain/connectors/google-drive/googleDriveTools";
import {
  extractUrls,
  inertContent,
  newRecipients,
  urlAppearsIn,
  type ContentProvenance,
} from "../../domain/connectors/inertContent";
import { isNotionWriteTool } from "../../domain/connectors/notion/notionTools";
import { isTelegramWriteTool } from "../../domain/connectors/telegram/telegramTools";
import type {
  ConnectorApprovalFacts,
  ConnectorAuditStage,
  ExternalWriteApprovalPort,
  ExternalWriteReasonCode,
} from "../../domain/connectorsHostPorts";
import { skillsInContextAudit } from "../../domain/skillInContext";
import { externalWriteFactsOf } from "../../domain/tools/externalWriteFacts";
import type { ConnectorsDb } from "../../infrastructure/sqlite/connectorsDatabase";
import type { ExternalWriteAdapter } from "./externalWriteAdapters";
import {
  chooseConnection,
  dailyLimitError,
  needsReauthMessage,
  reconnectCard,
  withoutConnectionField,
} from "./serviceConnectorTools";

// 对外写管线（ADR-0290 §5，SIGLA-2394）：写 tool → 对外写意图 → 对外写闸 → `external_write` 审批 → 执行（执行账本）→ 回执卡。
// - 建卡：选连接（只认授予到 write 的）→ 按清单 schema 规范化入参 → 闸 → 前置核验与事件快照 → 审批（意图哈希去重；Routine 来源另推一条）；
// - 批准：重跑闸（授予可能已被降级）→ 执行账本 `pending` → 重核前置 → 置 `submitted` → 发请求 → `settled` / `unresolved`；
// - 驱逐后收口：`submitted` 没结论的收成 `unresolved`，永不重发；还是 `pending` 的确定没发出。
// 审计只记对象 id 与闸结论，不存正文（ADR-0299 §6：修改过的收件人类字段记原值与改后值）。

export interface ExternalWriteDeps {
  readonly db: () => ConnectorsDb;
  readonly approvals: () => ExternalWriteApprovalPort;
  readonly manifestOf: (connectorId: string) => ConnectorManifest | undefined;
  /** 按 connector 不同的那几步（Calendar / Notion，`externalWriteAdapters.ts`）。 */
  readonly adapters: readonly ExternalWriteAdapter[];
  /** Routine 来源的卡：推一条把所有者叫回该 Run 的线程（ADR-0290 §6）。 */
  readonly onRoutineApproval: (approval: ConnectorApprovalFacts) => Promise<void>;
  /** 自有写自动执行的两个上限（KV，SIGLA-2395）。 */
  readonly autoLimits: () => Promise<AutoOwnWriteLimits>;
  /** 调用放行与记账（每日上限 + 留存出处，SIGLA-2398）。 */
  readonly admitCall: (call: {
    readonly botId: string;
    readonly toolCallId: string;
    readonly connectorId: string;
    readonly connectionId: string;
    readonly tool: string;
  }) => Promise<boolean>;
  readonly now: () => Date;
}

/** 建卡的结果：给模型的 tool 输出 + 落在在跑登记上的错误码 / 待重新授权的连接。 */
export interface ExternalWriteRequestResult {
  readonly output: unknown;
  readonly errorCode: string | null;
  readonly reauthConnectionId: string | null;
}

export function isExternalWriteTool(name: string): boolean {
  return (
    isGoogleCalendarWriteTool(name) ||
    isGoogleDriveWriteTool(name) ||
    isNotionWriteTool(name) ||
    isTelegramWriteTool(name) ||
    isGmailWriteTool(name) ||
    isCustomMcpToolName(name)
  );
}

function failure(
  code: string,
  message: string,
  cards: readonly unknown[] = [],
  reauthConnectionId: string | null = null,
): ExternalWriteRequestResult {
  return {
    output: cards.length === 0 ? { error: code, message } : { error: code, message, cards },
    errorCode: code,
    reauthConnectionId,
  };
}

/** 存下的意图（坏形状 = null：只可能是库被改坏，按失败收口）。 */
function intentOf(approval: ConnectorApprovalFacts): ExternalWriteIntent | null {
  const value = approval.intent;
  if (!isRecord(value)) return null;
  const { connectorId, connectionId, args } = value;
  return typeof connectorId === "string" && typeof connectionId === "string" && isRecord(args)
    ? { connectorId, connectionId, args }
    : null;
}

function contractOf(manifest: ConnectorManifest, name: string): ToolContract | undefined {
  return manifest.tools.find((tool) => tool.name === name);
}

const DENIAL_MESSAGES = {
  not_granted:
    "Nothing was changed: this bot no longer has write access to that connection (its access was changed after the card was created).",
  connection_unavailable:
    "Nothing was changed: the connection needs to be reconnected on the Connections page.",
  needs_scope:
    "Nothing was changed: the connection no longer has permission to write; the owner needs to grant it again.",
} as const;

export class ExternalWriteService {
  private readonly deps: ExternalWriteDeps;

  constructor(deps: ExternalWriteDeps) {
    this.deps = deps;
  }

  private adapterOf(name: string): ExternalWriteAdapter | undefined {
    return this.deps.adapters.find((adapter) => adapter.handles(name));
  }

  /** 闸的输入：此刻的授予、连接状态、写 scope 是否覆盖；`auto` = 第 4 条的输入（只在建卡时判自动）。 */
  private gate(
    manifest: ConnectorManifest,
    contract: ToolContract,
    connection: Connection | null,
    botId: string,
    auto?: OwnWriteAutoInput,
  ): ExternalWriteGateResult {
    const grant =
      connection === null
        ? null
        : this.deps.db().connections.grantOf(connection.connectionId, botId);
    // 自加 MCP 被参数闸拦下的只读调用（ADR-0293 §6）：授予到 read 即可，恒转人审（`tainted_mcp_args`）
    if (contract.facts.effect === "read") {
      if ((grant?.level ?? "off") === "off") return { decision: "deny", reason: "not_granted" };
      if (connection?.status !== "active") {
        return { decision: "deny", reason: "connection_unavailable" };
      }
      return { decision: "needs_approval", reasonCodes: ["tainted_mcp_args"] };
    }
    return externalWriteGate({
      level: grant?.level ?? "off",
      writeMode: grant?.writeMode ?? "ask",
      connectionStatus: connection?.status ?? "disconnected",
      scopesCovered:
        connection !== null && scopesCover(connection.scopes, manifest.oauth?.writeScopes ?? []),
      writeClass: externalWriteFactsOf(contract.facts)?.externalWriteClass ?? "send",
      ...(auto === undefined ? {} : { auto }),
    });
  }

  /** 对外写闸第 4 条的输入（ADR-0292 §6）：两个计数、目标空间、惰性内容检查。 */
  private async autoInput(input: {
    readonly botId: string;
    readonly connection: Connection;
    readonly runId: string | null;
    readonly contract: ToolContract;
    readonly presetModel: boolean;
    readonly tainted: boolean;
    readonly ownSpace: boolean;
    readonly payload: readonly string[];
    readonly provenance: ContentProvenance;
    readonly args: unknown;
  }): Promise<OwnWriteAutoInput> {
    const db = this.deps.db();
    const limits = await this.deps.autoLimits();
    const now = this.deps.now();
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    return {
      presetModel: input.presetModel,
      dailyAutoWrites: db.externalWrites.countAutoSince(
        input.botId,
        input.connection.connectionId,
        dayStart,
      ),
      dailyCap: limits.perDay,
      ownSpace: input.ownSpace,
      tainted: input.tainted,
      taintedAuto: externalWriteFactsOf(input.contract.facts)?.taintedAuto ?? "never",
      inert: inertContent(input.payload, input.provenance).inert,
      // 补不出 Run 的污染调用按已满算（fail-closed）
      taintedRunAutoWrites:
        input.runId === null
          ? Number.POSITIVE_INFINITY
          : db.externalWrites.countTaintedAutoInRun(input.botId, input.runId),
      taintedRunCap: limits.taintedPerRun,
      attachments: hasArtifactAttachments(input.args),
    };
  }

  /** 写 tool 调用 → 一张 `external_write` 确认卡（或作为结果回给模型的失败）。 */
  async request(input: {
    readonly botId: string;
    readonly name: string;
    readonly input: unknown;
    readonly manifest: ConnectorManifest;
    readonly runId: string | null;
    readonly source: RunSource;
    readonly toolCallId: string;
    readonly taintSources: readonly TaintSource[];
    /** 在场 skill（ADR-0307 §6.3）：harness 算出，随审批落库、`intent_created` 审计记 id + 版本 + 信任。缺省空。 */
    readonly skillsInContext?: readonly SkillInContext[];
    /** 本 Run 的模型来源是 `preset`（端点来源位为假，ADR-0241 §5）。 */
    readonly presetModel: boolean;
    /** 本 Run 上下文里的所有者消息与 tool 结果文本（惰性内容检查与发出卡警示的「原样出现过」依据）。 */
    readonly provenance: ContentProvenance;
    readonly signal?: AbortSignal;
  }): Promise<ExternalWriteRequestResult> {
    const { manifest, botId } = input;
    const contract = contractOf(manifest, input.name);
    const adapter = this.adapterOf(input.name);
    if (contract === undefined || adapter === undefined) {
      throw new Error(`"${input.name}" is not an external write tool`);
    }
    const db = this.deps.db();
    const readGated = contract.facts.effect === "read";
    const choice = chooseConnection(
      db,
      botId,
      manifest.id,
      input.input,
      readGated ? "read" : "write",
    );
    if (choice.kind === "invalid") return failure("invalid_input", choice.message);
    if (choice.kind === "none") {
      return failure(
        "connection_unavailable",
        `no ${manifest.title} connection has write access for this bot; the owner can set it to Write on the Connections page`,
      );
    }
    const { connection } = choice;
    const parsed = adapter.parseArgs(input.name, withoutConnectionField(input.input));
    if (!parsed.ok) return failure("invalid_input", parsed.message);
    if (
      !(await this.deps.admitCall({
        botId,
        toolCallId: input.toolCallId,
        connectorId: manifest.id,
        connectionId: connection.connectionId,
        tool: input.name,
      }))
    ) {
      const error = dailyLimitError(manifest.title);
      return failure(error.code, error.message);
    }
    const tainted = taintsContext(input.taintSources);
    const writeFacts = externalWriteFactsOf(contract.facts);
    const own = writeFacts?.externalWriteClass === "own";
    const writeMode = db.connections.grantOf(connection.connectionId, botId)?.writeMode ?? "ask";
    const ownSpace = adapter.ownSpace(input.name, parsed.args, connection);
    const payload = adapter.payloadTexts(input.name, parsed.args);
    // 自加 MCP 参数闸（ADR-0293 §6，在对外写闸之前）：自有写在污染 Run 里参数含来路不明的链接也转人审
    const argsGated =
      !readGated &&
      own &&
      isCustomMcpToolName(input.name) &&
      mcpArgsGate({ tainted, args: parsed.args, provenance: input.provenance }).decision ===
        "needs_approval";
    const gate = this.gate(
      manifest,
      contract,
      connection,
      botId,
      own && writeMode === "auto_own" && !argsGated
        ? await this.autoInput({
            botId,
            connection,
            runId: input.runId,
            contract,
            presetModel: input.presetModel,
            tainted,
            ownSpace,
            payload,
            provenance: input.provenance,
            args: parsed.args,
          })
        : undefined,
    );
    if (gate.decision === "deny") return this.denied(gate.reason, manifest, connection, botId);
    const common = {
      connection: {
        title: manifest.title,
        alias: connection.alias,
        externalAccount: connection.externalAccount,
      },
      send: !own,
      editableFields: writeFacts?.editableFields ?? [],
      // 「批准并自动」只给干净上下文里的自有写（ADR-0290 §6：污染 / 端点来源都不给，免得注入诱导放权）
      offerAutoOwn: own && writeMode === "ask" && !tainted && input.presetModel,
      ownSpace,
      ...((own && !readGated) || !tainted
        ? {}
        : {
            ...sendWarnings(
              adapter.recipients(input.name, parsed.args),
              connection.externalAccount,
              payload,
              input.provenance,
            ),
            warningsFor: (recipients: readonly string[], texts: readonly string[]) =>
              sendWarnings(recipients, connection.externalAccount, texts, input.provenance)
                .warnings,
          }),
    };
    let preview: unknown;
    try {
      preview = await adapter.prepareCard(input.name, parsed.args, common, {
        manifest,
        connection,
        runId: input.runId,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      });
    } catch (error) {
      if (error instanceof ConnectorToolError) {
        const known = error as ConnectorToolError<string>;
        if (known.code === "connection_unavailable") {
          return failure(
            "connection_unavailable",
            needsReauthMessage(manifest, connection),
            [reconnectCard(manifest, connection)],
            connection.connectionId,
          );
        }
        return failure(known.code, known.message);
      }
      return failure("connector_unavailable", `${manifest.title} could not be reached`);
    }
    const intent: ExternalWriteIntent = {
      connectorId: manifest.id,
      connectionId: connection.connectionId,
      args: parsed.args,
    };
    const request = {
      botId,
      kind: "external_write",
      action: input.name,
      intent,
      preview,
      source: input.source === "routine" ? "routine" : "user",
      sourceRunId: input.runId,
      sourceToolCallId: input.toolCallId,
      taintSources: input.taintSources,
      skillsInContext: input.skillsInContext ?? [],
      ...(writeFacts?.approvalTtlMs === undefined ? {} : { ttlMs: writeFacts.approvalTtlMs }),
    } as const;
    const audit = (
      approval: ConnectorApprovalFacts,
      reasonCodes: readonly ExternalWriteReasonCode[],
    ) => {
      db.audit.append({
        botId,
        approvalId: approval.id,
        stage: "intent_created",
        detail: {
          connector: manifest.id,
          connectionId: connection.connectionId,
          tool: input.name,
          intentHash: approval.intentHash,
          skillsInContext: skillsInContextAudit(approval.skillsInContext),
        },
      });
      db.audit.append({
        botId,
        approvalId: approval.id,
        stage: "gated",
        detail: { decision: gate.decision, reasonCodes },
      });
    };
    // 自有写 `auto_own` 过了第 4 条：照样建一张审批（执行账本 / 驱逐回读 / 审计挂在它上），当场由 `policy` 放行执行。
    if (gate.decision === "allow") {
      const done = await this.deps
        .approvals()
        .executeWithinPolicy(request, (approval) => audit(approval, []));
      return {
        output: done.duplicate
          ? this.deps.approvals().awaitingOutput(done.approval, true)
          : this.deps.approvals().executedWithinPolicyOutput(done.approval),
        errorCode: null,
        reauthConnectionId: null,
      };
    }
    const reasonCodes: ExternalWriteReasonCode[] = [...gate.reasonCodes];
    if (argsGated && !reasonCodes.includes("tainted_mcp_args"))
      reasonCodes.push("tainted_mcp_args");
    if (tainted && !reasonCodes.includes("tainted_context")) reasonCodes.push("tainted_context");
    const requested = await this.deps.approvals().request({ ...request, reasonCodes });
    const { approval, duplicate } = requested;
    if (!duplicate) {
      audit(approval, reasonCodes);
      // 同一意图复用了已有的卡：那张卡建时已推过，不重复推。
      if (input.source === "routine")
        await this.deps.onRoutineApproval(approval).catch(() => undefined);
    }
    return {
      output: this.deps.approvals().awaitingOutput(approval, duplicate),
      errorCode: null,
      reauthConnectionId: null,
    };
  }

  private denied(
    reason: "not_granted" | "connection_unavailable" | "needs_scope",
    manifest: ConnectorManifest,
    connection: Connection,
    botId: string,
  ): ExternalWriteRequestResult {
    switch (reason) {
      case "not_granted":
        return failure("connection_unavailable", DENIAL_MESSAGES.not_granted);
      case "connection_unavailable":
        return failure(
          "connection_unavailable",
          needsReauthMessage(manifest, connection),
          [reconnectCard(manifest, connection)],
          connection.connectionId,
        );
      case "needs_scope": {
        const card: ConnectionGrantPermissionCardWire = {
          kind: "connection.grant_permission",
          connectionId: connection.connectionId,
          connectorId: manifest.id,
          title: manifest.title,
          alias: connection.alias,
          botId,
        };
        return failure(
          "connection_needs_scope",
          `the ${manifest.title} connection "${connection.alias}" no longer has permission to write; tell the owner and point them to the Grant permission card`,
          [card],
        );
      }
    }
  }

  /**
   * 「带修改批准」（ADR-0290 §6）：卡上改过的字段并进存下的入参、按清单 schema 重新规范化。改了不可编辑的字段 / 改完不合规 → null
   *（调用方回 400，卡不动）。
   */
  editedIntent(
    approval: ConnectorApprovalFacts,
    fields: Readonly<Record<string, unknown>>,
  ): ExternalWriteIntent | null {
    const intent = intentOf(approval);
    const manifest = intent === null ? undefined : this.deps.manifestOf(intent.connectorId);
    const contract = manifest === undefined ? undefined : contractOf(manifest, approval.action);
    const adapter = this.adapterOf(approval.action);
    if (intent === null || contract === undefined || adapter === undefined) return null;
    // 清单声明的可编辑字段 ∩ 这张卡给出的（卡可以按对象收窄，如带附件的 Gmail 草稿不给改）
    const offered = isRecord(approval.preview) ? approval.preview["editableFields"] : undefined;
    const editable = new Set(
      (externalWriteFactsOf(contract.facts)?.editableFields ?? []).filter(
        (field) => !Array.isArray(offered) || offered.includes(field),
      ),
    );
    const keys = Object.keys(fields);
    if (keys.length === 0 || keys.some((key) => !editable.has(key))) return null;
    const parsed = adapter.parseArgs(approval.action, { ...intent.args, ...fields });
    return parsed.ok ? { ...intent, args: parsed.args } : null;
  }

  /** 批准后执行（ApprovalService 的执行表）：结果原样进回执与审计。 */
  async execute(
    approval: ConnectorApprovalFacts,
    /** 带修改批准时改之前的意图（审计记收件人类字段的原值与改后值）。 */
    original?: ExternalWriteIntent,
  ): Promise<{ readonly ok: boolean; readonly result: ExternalWriteResult }> {
    const db = this.deps.db();
    const botId = approval.botId;
    const intent = intentOf(approval);
    const manifest = intent === null ? undefined : this.deps.manifestOf(intent.connectorId);
    const contract = manifest === undefined ? undefined : contractOf(manifest, approval.action);
    const adapter = this.adapterOf(approval.action);
    if (
      botId === null ||
      intent === null ||
      manifest === undefined ||
      contract === undefined ||
      adapter === undefined ||
      !adapter.handles(approval.action) ||
      !manifest.tools.some((tool) => tool.name === approval.action)
    ) {
      return this.reject(
        approval,
        "internal",
        "Nothing was changed: the request could not be read.",
      );
    }
    const audit = (stage: ConnectorAuditStage, detail: Readonly<Record<string, unknown>>) =>
      db.audit.append({ botId, approvalId: approval.id, stage, detail });
    audit("approved", {
      by: approval.decidedBy,
      ...(original === undefined ? {} : editAudit(original, intent)),
      ...(adapter.approvalAudit === undefined
        ? {}
        : await adapter.approvalAudit(
            approval.action,
            intent.args,
            original?.args,
            approval.preview,
          )),
    });
    const connection = db.connections.get(intent.connectionId);
    // 批准那一刻重跑闸（ADR-0290 §5）：授予降级 / 连接失效 / scope 被收回的卡被拒，什么都不发。
    const gate = this.gate(manifest, contract, connection, botId);
    if (gate.decision === "deny" || connection === null) {
      const reason = gate.decision === "deny" ? gate.reason : "connection_unavailable";
      audit("gated", { decision: "deny", reason });
      return this.reject(approval, reason, DENIAL_MESSAGES[reason]);
    }
    const ledger = db.externalWrites.register({
      approvalId: approval.id,
      botId,
      connectionId: connection.connectionId,
      auto: approval.decidedBy === "policy",
      sourceRunId: approval.sourceRunId,
      tainted: approval.taintSources.length > 0,
    });
    // 已有一次尝试（不该出现：一张审批只执行一次）：按回读收口，不重发。
    if (ledger === null) return { ok: false, result: this.recoverResult(approval.id) };
    let row = ledger;
    const outcome = await adapter.execute(approval.action, intent.args, {
      manifest,
      connection,
      botId,
      runId: null,
      approvalId: approval.id,
      auto: approval.decidedBy === "policy",
      preview: approval.preview,
      submit: () => {
        const submitted = db.externalWrites.advance(row, "submit");
        if (submitted === null) return false;
        row = submitted;
        audit("submitted", {});
        return true;
      },
    });
    switch (outcome.kind) {
      case "applied": {
        const result: ExternalWriteResult = { ok: true, objectId: outcome.objectId };
        db.externalWrites.advance(row, "settle", result);
        audit("settled", { ok: true, objectId: outcome.objectId });
        return { ok: true, result };
      }
      case "rejected": {
        const result: ExternalWriteResult = {
          ok: false,
          error: outcome.error,
          message: outcome.message,
        };
        db.externalWrites.advance(row, "settle", result);
        audit("settled", { ok: false, error: outcome.error });
        return { ok: false, result };
      }
      case "unresolved": {
        const result = unresolvedResult(manifest.title);
        db.externalWrites.advance(row, "unresolve", result);
        audit("unresolved", {});
        return { ok: false, result };
      }
    }
  }

  /**
   * 驱逐 / 重启后收口（ApprovalService 的回读）：`submitted` 没结论的收成 `unresolved`（永不重发）；还是 `pending` 或没登记的确定没发出；
   * 已有结论的原样回。
   */
  recover(
    approval: ConnectorApprovalFacts,
  ): Promise<{ readonly ok: boolean; readonly result: ExternalWriteResult }> {
    const result = this.recoverResult(approval.id);
    return Promise.resolve({ ok: result.ok, result });
  }

  private recoverResult(approvalId: string): ExternalWriteResult {
    const db = this.deps.db();
    const row = db.externalWrites.get(approvalId);
    const approval = db.approvals.get(approvalId);
    const title = this.titleOf(approval);
    const audit = (
      stage: "unresolved" | "recovered",
      detail: Readonly<Record<string, unknown>>,
    ) => {
      if (approval?.botId != null) {
        db.audit.append({ botId: approval.botId, approvalId, stage, detail });
      }
    };
    if (row === null || row.status === "pending") {
      const result: ExternalWriteResult = {
        ok: false,
        error: "interrupted",
        message: "Carrying it out was interrupted before anything was sent; nothing was changed.",
      };
      if (row !== null) db.externalWrites.advance(row, "settle", result);
      audit("recovered", { sent: false });
      return result;
    }
    if (row.status === "submitted") {
      const result = unresolvedResult(title);
      db.externalWrites.advance(row, "unresolve", result);
      audit("unresolved", {});
      return result;
    }
    const stored = row.outcome as ExternalWriteResult | null;
    return stored ?? unresolvedResult(title);
  }

  private titleOf(approval: ConnectorApprovalFacts | null): string {
    const intent = approval === null ? null : intentOf(approval);
    return (
      (intent === null ? undefined : this.deps.manifestOf(intent.connectorId)?.title) ??
      "the service"
    );
  }

  /**
   * 「批准并让此 bot 自动执行」（ADR-0290 §6）能用在这张卡上吗：按建卡时存下的那一位（自有写、当时是 `ask`、上下文干净），再核一次
   * 污染来源（卡来自污染 Run 时永不给，ADR-0292 §6）。能 → 回那个连接 id。
   */
  autoOwnTarget(approval: ConnectorApprovalFacts): string | null {
    if (approval.kind !== "external_write" || taintsContext(approval.taintSources)) return null;
    const intent = intentOf(approval);
    const preview = approval.preview;
    return intent !== null && isRecord(preview) && preview["offerAutoOwn"] === true
      ? intent.connectionId
      : null;
  }

  /**
   * 把该 bot 对这个连接的确认方式切成 `auto_own` 并写审计（卡上「批准并自动」）。授予此刻已不是 `write`（等待期间被降级）就不切：
   * 确认方式只是 `write` 上的附加项。回是否切了。
   */
  enableAutoOwn(approval: ConnectorApprovalFacts, connectionId: string, client: string): boolean {
    const db = this.deps.db();
    const botId = approval.botId;
    if (botId === null) return false;
    const grant = db.connections.grantOf(connectionId, botId);
    if (grant?.level !== "write") return false;
    if (grant.writeMode === "auto_own") return true;
    db.connections.setGrants([{ connectionId, botId, level: "write", writeMode: "auto_own" }]);
    const change: ConnectionGrantChange = {
      connectionId,
      connector: db.connections.get(connectionId)?.connectorId ?? "",
      botId,
      from: "write",
      to: "write",
      writeModeFrom: grant.writeMode ?? "ask",
      writeMode: "auto_own",
      via: "approval_card",
      client,
    };
    db.audit.append({
      botId: null,
      approvalId: approval.id,
      stage: "connection_grant_changed",
      detail: { ...change },
    });
    return true;
  }

  /** 拒绝 / 过期（ApprovalService 结算后）：补一条审计。 */
  settledWithoutExecution(approval: ConnectorApprovalFacts): void {
    if (approval.kind !== "external_write" || approval.botId === null) return;
    if (approval.status !== "denied" && approval.status !== "expired") return;
    this.deps.db().audit.append({
      botId: approval.botId,
      approvalId: approval.id,
      stage: approval.status,
      detail: { by: approval.decidedBy },
    });
  }

  private reject(
    _approval: ConnectorApprovalFacts,
    error: ExternalWriteFailure,
    message: string,
  ): { readonly ok: false; readonly result: ExternalWriteResult } {
    return { ok: false, result: { ok: false, error, message } };
  }
}

function unresolvedResult(title: string): ExternalWriteResult {
  return {
    ok: false,
    error: "unresolved",
    message: `The request reached ${title} but its outcome is unknown, and it will not be retried. Ask the owner to check ${title} to see whether it took effect.`,
  };
}

/** 带修改批准的审计（ADR-0299 §6）：改了哪些字段；收件人类字段记原值与改后值，其余不记内容。 */
function editAudit(
  original: ExternalWriteIntent,
  edited: ExternalWriteIntent,
): Readonly<Record<string, unknown>> {
  const fields = Object.keys(edited.args).filter(
    (key) => JSON.stringify(original.args[key]) !== JSON.stringify(edited.args[key]),
  );
  return {
    editedFields: fields,
    ...(fields.includes("attendees")
      ? { attendeesBefore: original.args["attendees"], attendeesAfter: edited.args["attendees"] }
      : {}),
  };
}

/** 污染 Run 里发出卡的警示（ADR-0292 §5）：没有可警示的回空对象（不带 `warnings` 键）。 */
function sendWarnings(
  recipients: readonly string[],
  externalAccount: string | null,
  payload: readonly string[],
  provenance: ContentProvenance,
): { readonly warnings?: ExternalWriteWarnings } {
  const warnings: ExternalWriteWarnings = {
    newRecipients: newRecipients(
      recipients,
      externalAccount === null ? [] : [externalAccount],
      provenance,
    ),
    unverifiedLinks: [
      ...new Set(payload.flatMap(extractUrls).filter((url) => !urlAppearsIn(url, provenance))),
    ],
  };
  return warnings.newRecipients.length === 0 && warnings.unverifiedLinks.length === 0
    ? {}
    : { warnings };
}
