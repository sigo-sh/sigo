import type { DirectoryFreshness, LocalCoreStatus } from "@sigo/environment/contract";
import {
  environmentName,
  type CoreObservationRoute,
  type CoreSession,
  type CoreSessions,
} from "@sigo/environment/server";
import { z } from "zod";

import {
  coreDirectorySchema,
  type TerminalDirectory,
  type TerminalReference,
} from "../contract.ts";
import { HERDR_SEEN_LABEL } from "../inbox.ts";
import type { ProgramResolver } from "../programs.ts";
import { loadProgramResolver } from "./program-table.ts";

export class TerminalUnavailable extends Error {}

/** 观察流断了但终端仍在运行（core 连接或单窗格流中断）：调用方按连接断开处理、可重连，不当作终端结束。 */
export class TerminalStreamLost extends Error {
  constructor() {
    super("Terminal observation stream interrupted");
    this.name = "TerminalStreamLost";
  }
}

/** core `terminal.list` 的终端记录里本层用得上的字段；其余字段 coreDirectorySchema 会丢掉。 */
const coreTerminalSchema = z.object({
  address: z.string(),
  name: z.string().nullable().optional(),
  title: z.string().optional(),
  state: z.enum(["live", "finished"]),
  cwd: z.string().max(4096).optional(),
  argv: z.array(z.string()).optional(),
  foreground: z
    .object({ cwd: z.string().max(4096).optional(), argv: z.array(z.string()).optional() })
    .nullish(),
  status: z.object({ app: z.string().optional() }).nullish(),
  exit_code: z.number().int().nullish(),
  finished_ms: z.number().int().nonnegative().nullish(),
});

const coreTerminalListSchema = z.object({
  terminals: z.array(coreTerminalSchema).optional(),
});

function projectCoreDirectory(
  { coreId, name, machine, status, directory }: CoreSession,
  programOf?: ProgramResolver,
) {
  const listed = coreTerminalListSchema.safeParse(directory);
  // 前台进程的 cwd 比启动目录新；窗格副标题用它在仓库投影里找 worktree。
  // 已结束的终端带上退出码和结束时间（窗格的「进程已退出 · 代码 N」）；运行中的不带。
  // 程序按 herdr-app 的规则认：agent 上报的 app 优先，再看前台进程的 argv，最后是启动命令。
  const terminals = listed.success
    ? listed.data.terminals?.map(
        ({ foreground, argv, status, exit_code, finished_ms, ...terminal }) => {
          const cwd = foreground?.cwd ?? terminal.cwd;
          const running = foreground?.argv?.length ? foreground.argv : (argv ?? []);
          return Object.assign(
            terminal,
            cwd ? { cwd } : {},
            programOf ? { program: programOf(status?.app, running) } : {},
            terminal.state === "finished" ? { exitCode: exit_code ?? null } : {},
            terminal.state === "finished" && finished_ms != null ? { finishedAt: finished_ms } : {},
          );
        },
      )
    : undefined;
  const targetStatus = machine?.targetStatus;
  const machineFreshness =
    targetStatus?.freshness ?? (machine && machine.state !== "connected" ? "stale" : undefined);
  return coreDirectorySchema.parse({
    coreId,
    name,
    ...(machine && {
      machine: {
        id: machine.id,
        name: machine.name,
        state: targetStatus?.state === "identity_mismatch" ? "identity_mismatch" : machine.state,
        ...(targetStatus?.rawState !== undefined && { rawState: targetStatus.rawState }),
        since: targetStatus?.since ?? machine.since_ms,
        why: targetStatus?.why ?? machine.why,
        host: targetStatus?.host ?? machine.host,
        version: targetStatus?.version ?? machine.version,
        ...(targetStatus?.generation !== undefined && { generation: targetStatus.generation }),
        ...(targetStatus?.lastSyncedAt !== undefined && {
          lastSyncedAt: targetStatus.lastSyncedAt,
        }),
        ...(targetStatus?.expectedId !== undefined && { expectedId: targetStatus.expectedId }),
        ...(targetStatus?.actualId !== undefined && { actualId: targetStatus.actualId }),
      },
    }),
    ...((machineFreshness ?? status?.freshness) && {
      freshness: machineFreshness ?? status?.freshness,
    }),
    terminals,
  });
}

function aggregateCoreStatus(sessions: readonly CoreSession[]): {
  freshness?: DirectoryFreshness;
  coreStatus?: LocalCoreStatus;
} {
  const localStatuses = sessions.flatMap((session) =>
    !session.machine && session.status ? [session.status] : [],
  );
  if (localStatuses.length === 0) return {};
  const stale = localStatuses.find((status) => status.freshness === "stale");
  const syncing = localStatuses.find((status) => status.freshness === "syncing");
  const chosen = stale ?? syncing ?? localStatuses[0];
  if (!chosen) return {};
  const freshness: DirectoryFreshness = stale ? "stale" : syncing ? "syncing" : "fresh";
  return {
    freshness,
    coreStatus: { ...chosen, freshness },
  };
}

export async function listTerminals(
  coreSessions: CoreSessions,
  environmentId: string,
  signal?: AbortSignal,
  options?: { refresh?: boolean },
): Promise<TerminalDirectory> {
  const [sessions, programOf] = await Promise.all([
    coreSessions.list(signal, {
      finished: true,
      ...(options?.refresh && { refresh: true }),
    }),
    loadProgramResolver(),
  ]);
  const summary = aggregateCoreStatus(sessions);
  return {
    environmentId,
    name: environmentName(),
    ...summary,
    cores: sessions.map((session) => projectCoreDirectory(session, programOf)),
  };
}

const liveTerminalStateSchema = z.object({ state: z.enum(["live", "finished"]) });

export async function findLiveTerminal(
  coreSessions: CoreSessions,
  environmentId: string,
  reference: TerminalReference,
  signal: AbortSignal,
): Promise<CoreSession> {
  if (reference.environmentId !== environmentId) throw new TerminalUnavailable();
  const core = await coreSessions.find(reference.coreId, signal);
  if (!core) throw new TerminalUnavailable();
  // 机器目标离线或永久身份失配时直接拒绝附着，绝不向同址新 core 发起连接。
  if (
    core.machine &&
    (core.machine.state !== "connected" || core.machine.targetStatus?.state === "identity_mismatch")
  ) {
    throw new TerminalUnavailable();
  }
  const { terminals } = projectCoreDirectory(core);
  const candidate = terminals.find(({ address }) => address === reference.address);
  if (candidate?.state === "live") {
    // 共享投影处于待同步时，先向 core 核验目标仍为 live，避免过期投影放行已结束/已删除的终端。
    if (core.status && core.status.freshness !== "fresh") {
      const facts = liveTerminalStateSchema.safeParse(
        await core.terminal(reference.address, signal),
      );
      if (facts.success && facts.data.state === "live") return core;
      throw new TerminalUnavailable();
    }
    return core;
  }
  if (core.status) {
    // 共享投影可能尚未收到刚创建终端的事件；单终端 terminal.get 直接由 core 核验身份与最新状态，不触发全量 terminal.list。
    const facts = liveTerminalStateSchema.safeParse(await core.terminal(reference.address, signal));
    if (facts.success && facts.data.state === "live") return core;
  }
  throw new TerminalUnavailable();
}

/** `terminal.get` 里重新运行要沿用的字段。 */
const finishedTerminalSchema = z.object({
  state: z.enum(["live", "finished"]),
  argv: z.array(z.string()).min(1),
  cwd: z.string().nullish(),
  name: z.string().nullish(),
  labels: z.record(z.string(), z.string()).optional(),
  keep: z.boolean().optional(),
});

/**
 * 按已结束终端的原命令、目录、名字和标签在同一 core 上再起一个，返回新终端的地址和所在 core。
 * 终端不存在、还在运行、没有可沿用的命令，或 `admit` 在起新终端前否决时抛 `TerminalUnavailable`。
 */
export async function rerunTerminal(
  coreSessions: CoreSessions,
  environmentId: string,
  reference: TerminalReference,
  signal: AbortSignal,
  admit: (core: CoreSession) => Promise<boolean> = async () => true,
): Promise<{ core: CoreSession; address: string }> {
  if (reference.environmentId !== environmentId) throw new TerminalUnavailable();
  const core = await coreSessions.find(reference.coreId, signal);
  if (!core) throw new TerminalUnavailable();
  const facts = finishedTerminalSchema.safeParse(await core.terminal(reference.address, signal));
  if (!facts.success || facts.data.state !== "finished") throw new TerminalUnavailable();
  if (!(await admit(core))) throw new TerminalUnavailable();
  const { argv, cwd, name, labels, keep } = facts.data;
  const address = await core.run(
    {
      argv,
      cwd: cwd ?? null,
      name: name ?? null,
      labels: { ...labels, [HERDR_SEEN_LABEL]: "0" },
      keep: keep ?? false,
    },
    signal,
  );
  return { core, address };
}

export async function* observeTerminal(
  coreSessions: CoreSessions,
  environmentId: string,
  reference: TerminalReference,
  signal: AbortSignal,
  onRoute?: (route: CoreObservationRoute) => void,
  options?: Parameters<CoreSession["observe"]>[3],
): ReturnType<CoreSession["observe"]> {
  const core = await findLiveTerminal(coreSessions, environmentId, reference, signal);
  let attached = false;
  for await (const event of core.observe(reference.address, signal, onRoute, options)) {
    attached = true;
    yield event;
  }
  if (!attached) throw new TerminalUnavailable();
  if (signal.aborted) return;
  // 流在没有终端结束的情况下断了（core 那头的观察通道被切断，SIGO-262）：终端还活着就报流中断，
  // 让窗格显示断流并可重连，而不是「终端链接已失效」。
  const facts = liveTerminalStateSchema.safeParse(
    await core.terminal(reference.address, signal).catch(() => undefined),
  );
  if (facts.success && facts.data.state === "live") throw new TerminalStreamLost();
}

/**
 * 终端屏幕末尾的若干非空行（去掉行尾空白），用于提醒里的上下文；终端已不在时返回空数组。
 */
export async function readTerminalTail(
  coreSessions: CoreSessions,
  environmentId: string,
  reference: TerminalReference,
  count: number,
  signal: AbortSignal,
): Promise<string[]> {
  if (reference.environmentId !== environmentId || count <= 0) return [];
  const core = await coreSessions.find(reference.coreId, signal);
  const text = await core?.screen(reference.address, signal);
  if (!text) return [];
  return text
    .split("\n")
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .slice(-count);
}
