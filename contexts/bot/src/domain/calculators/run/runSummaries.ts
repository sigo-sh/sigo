// Run 摘要随消息走（ADR-0229 §4，SIGLA-1896；FINDINGS Q3）：不回写 Think 行，在读出时从 `runs` 表投影进消息 metadata，
// 与审批回执（`attachApprovalReceipts`）同一个投影环节。客户端经增量帧与正文同帧收到，不再按消息 id 拼 `GET /runs`。
import type { UIMessage } from "ai";

import { skillVersionKey, webDomainOf } from "@sigla/agent-tooling";

import type { Run } from "../../entities/run";
import {
  DESKTOP_COMMAND_INPUT_METADATA_KEY,
  MESSAGE_CREATED_AT_METADATA_KEY,
  MESSAGE_ENTRY_METADATA_KEY,
  MESSAGE_INPUT_METADATA_KEY,
  ROUTINE_INPUT_METADATA_KEY,
  RUN_SUMMARY_METADATA_KEY,
  type ChannelMessageEntry,
  type DesktopCommandInputMetadata,
  type RoutineInputMetadata,
  type RunSummaryMetadata,
} from "../../value-objects/threadSyncProtocol";

/**
 * - 末条 bot 消息（`runs.last_message_id`）挂 `metadata.run`：只认已收尾的 Run；续跑与原 Run 同挂一条时取最晚开始的；
 * - Routine 输入消息（routine 来源的 `runs.first_message_id`）挂 `metadata.routine = { routineId, hits, delivery }`，提交即有、不等收尾；
 *   Think 里已有的 `{ source: "routine" }` 原样保留。
 *
 * - 从外部 Channel 进来的用户消息挂 `metadata.entry`（SIGLA-2467，ADR-0306 §1）：只认调用方给的 `channelEntries`（所有者 DO 的
 *   `channel_turns`）；其中语音转写进来的再挂 `metadata.input = "voice"`（SIGLA-2474，ADR-0306 §10）。
 *
 * 这几个键只认服务端记录：消息上已有的同名 metadata（客户端写进新消息的）一律先剥掉。
 *
 * `sourceUrls`：读过网页内容（`readUntrusted`）的用户来源 Run → 它各次 tool 调用读过的来源 URL（按调用顺序），供摘要上的
 * `untrustedDomains`；调用方只需给这几个 Run 读 tool 明细。
 */
export function attachRunSummaries(
  messages: readonly UIMessage[],
  runs: readonly Run[],
  sourceUrls: ReadonlyMap<string, readonly string[]>,
  /** `desktop_command` 来源 Run → 唤起它的后台命令（key = runId，SIGLA-2256）。 */
  desktopCommands: ReadonlyMap<string, DesktopCommandInputMetadata> = new Map(),
  /** skill 版本 → 显示名（key = `skillVersionKey`，SIGLA-2480）：缺的版本（已硬删）不进「Used skills」。 */
  skillLabels: ReadonlyMap<string, string> = new Map(),
  /** 外部 Channel 进来的用户消息 id → 入口与输入方式（SIGLA-2467 / 2474）；App 里发的不在表里。 */
  channelEntries: ReadonlyMap<string, ChannelMessageEntry> = new Map(),
): UIMessage[] {
  const byLast = new Map<string, SettledRun>();
  const byFirst = new Map<string, Run>();
  const commandByFirst = new Map<string, DesktopCommandInputMetadata>();
  const tainted = new Map<string, string[]>();
  for (const run of runs) {
    if (isTainted(run)) {
      const domains = tainted.get(run.lastMessageId) ?? [];
      for (const url of sourceUrls.get(run.runId) ?? []) {
        const domain = webDomainOf(url);
        if (domain !== null && !domains.includes(domain)) domains.push(domain);
      }
      tainted.set(run.lastMessageId, domains);
    }
    if (isSettled(run) && run.lastMessageId !== null) {
      const current = byLast.get(run.lastMessageId);
      if (current === undefined || run.startedAt > current.startedAt)
        byLast.set(run.lastMessageId, run);
    }
    if (run.source === "routine" && run.firstMessageId !== null)
      byFirst.set(run.firstMessageId, run);
    const command = desktopCommands.get(run.runId);
    if (run.source === "desktop_command" && run.firstMessageId !== null && command !== undefined)
      commandByFirst.set(run.firstMessageId, command);
  }
  return messages.map((message) => {
    const summary = byLast.get(message.id);
    const routine = byFirst.get(message.id);
    const command = commandByFirst.get(message.id);
    const entry = channelEntries.get(message.id);
    const metadata = isRecord(message.metadata) ? message.metadata : {};
    const carries =
      RUN_SUMMARY_METADATA_KEY in metadata ||
      ROUTINE_INPUT_METADATA_KEY in metadata ||
      DESKTOP_COMMAND_INPUT_METADATA_KEY in metadata ||
      MESSAGE_ENTRY_METADATA_KEY in metadata ||
      MESSAGE_INPUT_METADATA_KEY in metadata;
    if (
      summary === undefined &&
      routine === undefined &&
      command === undefined &&
      entry === undefined &&
      !carries
    )
      return message;
    const {
      [RUN_SUMMARY_METADATA_KEY]: _forgedRun,
      [ROUTINE_INPUT_METADATA_KEY]: _forgedRoutine,
      [DESKTOP_COMMAND_INPUT_METADATA_KEY]: _forgedCommand,
      [MESSAGE_ENTRY_METADATA_KEY]: _forgedEntry,
      [MESSAGE_INPUT_METADATA_KEY]: _forgedInput,
      ...rest
    } = metadata;
    return {
      ...message,
      metadata: {
        ...rest,
        ...(summary === undefined
          ? {}
          : {
              [RUN_SUMMARY_METADATA_KEY]: toRunSummary(
                summary,
                tainted.get(message.id) ?? null,
                skillLabels,
              ),
            }),
        ...(routine === undefined ? {} : { [ROUTINE_INPUT_METADATA_KEY]: toRoutineInput(routine) }),
        ...(command === undefined ? {} : { [DESKTOP_COMMAND_INPUT_METADATA_KEY]: command }),
        ...(entry === undefined ? {} : { [MESSAGE_ENTRY_METADATA_KEY]: entry.entry }),
        ...(entry?.input === "voice" ? { [MESSAGE_INPUT_METADATA_KEY]: entry.input } : {}),
      },
    };
  });
}

type SettledRun = Run & { readonly status: RunSummaryMetadata["status"] };

function isSettled(run: Run): run is SettledRun {
  return run.status !== "running";
}

/** 确认卡警示只认用户来源的 Run（Routine 来源的 Run 不出确认卡给用户当场答）。 */
function isTainted(run: Run): run is Run & { readonly lastMessageId: string } {
  return run.source === "user" && run.readUntrusted && run.lastMessageId !== null;
}

function toRunSummary(
  run: SettledRun,
  untrustedDomains: readonly string[] | null,
  skillLabels: ReadonlyMap<string, string>,
): RunSummaryMetadata {
  return {
    runId: run.runId,
    status: run.status,
    durationMs:
      run.finishedAt === null
        ? 0
        : Math.max(0, Date.parse(run.finishedAt) - Date.parse(run.startedAt)),
    inputTokens: run.inputTokens,
    outputTokens: run.outputTokens,
    // 托管 Run 不下发美元花费（ADR-0239 §3，SIGLA-2030）；按 Run 自己记的接入方式判。
    costUsd: run.modelAccess === "hosted" ? null : run.costEstimateUsd,
    toolCount: run.toolCallCount,
    untrustedDomains,
    usedSkills: run.loadedSkills.flatMap((item) => {
      const label = skillLabels.get(skillVersionKey(item.skillId, item.version));
      return label === undefined ? [] : [{ skillId: item.skillId, version: item.version, label }];
    }),
  };
}

function toRoutineInput(run: Run): RoutineInputMetadata {
  return { routineId: run.routineId, hits: run.hits, delivery: run.delivery };
}

/**
 * 消息进线程的时刻（`thread_versions.created_at`）投影成 `metadata.createdAt`，供客户端定位 [[未读分界]]（SIGLA-1897）。
 * 只认服务端记录：消息上已有的同名键（客户端写进新消息的）先剥掉；没有记录（迁移前的消息）就不挂。
 */
export function attachMessageTimes(
  messages: readonly UIMessage[],
  createdAt: ReadonlyMap<string, string>,
): UIMessage[] {
  return messages.map((message) => {
    const at = createdAt.get(message.id);
    const metadata = isRecord(message.metadata) ? message.metadata : {};
    if (at === undefined && !(MESSAGE_CREATED_AT_METADATA_KEY in metadata)) return message;
    const { [MESSAGE_CREATED_AT_METADATA_KEY]: _forged, ...rest } = metadata;
    return {
      ...message,
      metadata: { ...rest, ...(at === undefined ? {} : { [MESSAGE_CREATED_AT_METADATA_KEY]: at }) },
    };
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
