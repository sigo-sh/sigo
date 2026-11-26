import { environmentName, type CoreSession, type CoreSessions } from "@sigo/environment/server";
import { z } from "zod";

import {
  coreDirectorySchema,
  type TerminalDirectory,
  type TerminalReference,
} from "../contract.ts";

export class TerminalUnavailable extends Error {}

/** core `terminal.list` 的终端记录里本层用得上的字段；其余字段 coreDirectorySchema 会丢掉。 */
const coreTerminalSchema = z.object({
  address: z.string(),
  name: z.string().nullable().optional(),
  title: z.string().optional(),
  state: z.enum(["live", "finished"]),
  cwd: z.string().max(4096).optional(),
  foreground: z.object({ cwd: z.string().max(4096).optional() }).nullish(),
});

const coreTerminalListSchema = z.object({
  terminals: z.array(coreTerminalSchema).optional(),
});

function projectCoreDirectory({ coreId, name, directory }: CoreSession) {
  const listed = coreTerminalListSchema.safeParse(directory);
  // 前台进程的 cwd 比启动目录新；窗格副标题用它在仓库投影里找 worktree。
  const terminals = listed.success
    ? listed.data.terminals?.map(({ foreground, ...terminal }) => {
        const cwd = foreground?.cwd ?? terminal.cwd;
        return cwd ? Object.assign(terminal, { cwd }) : terminal;
      })
    : undefined;
  return coreDirectorySchema.parse({ coreId, name, terminals });
}

export async function listTerminals(
  coreSessions: CoreSessions,
  environmentId: string,
): Promise<TerminalDirectory> {
  const sessions = await coreSessions.list();
  return {
    environmentId,
    name: environmentName(),
    cores: sessions.map(projectCoreDirectory),
  };
}

export async function findLiveTerminal(
  coreSessions: CoreSessions,
  environmentId: string,
  reference: TerminalReference,
  signal: AbortSignal,
): Promise<CoreSession> {
  if (reference.environmentId !== environmentId) throw new TerminalUnavailable();
  const core = await coreSessions.find(reference.coreId, signal);
  if (!core) throw new TerminalUnavailable();
  const { terminals } = projectCoreDirectory(core);
  if (!terminals.some(({ address, state }) => address === reference.address && state === "live"))
    throw new TerminalUnavailable();

  return core;
}

export async function* observeTerminal(
  coreSessions: CoreSessions,
  environmentId: string,
  reference: TerminalReference,
  signal: AbortSignal,
): ReturnType<CoreSession["observe"]> {
  const core = await findLiveTerminal(coreSessions, environmentId, reference, signal);
  let attached = false;
  for await (const event of core.observe(reference.address, signal)) {
    attached = true;
    yield event;
  }
  if (!attached) throw new TerminalUnavailable();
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
