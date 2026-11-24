import type { CoreSession, CoreSessions } from "@herdbeat/environment/server";

import {
  coreDirectorySchema,
  type TerminalDirectory,
  type TerminalReference,
} from "../contract.ts";

export class TerminalUnavailable extends Error {}

function projectCoreDirectory(coreId: string, directory: unknown) {
  const terminals =
    typeof directory === "object" && directory && "terminals" in directory
      ? directory.terminals
      : undefined;
  return coreDirectorySchema.parse({ coreId, terminals });
}

export async function listTerminals(
  coreSessions: CoreSessions,
  environmentId: string,
): Promise<TerminalDirectory> {
  const sessions = await coreSessions.list();
  return {
    environmentId,
    cores: sessions.map(({ coreId, directory }) => projectCoreDirectory(coreId, directory)),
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
  const { terminals } = projectCoreDirectory(core.coreId, core.directory);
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
