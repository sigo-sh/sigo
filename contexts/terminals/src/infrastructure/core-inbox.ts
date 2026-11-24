import type { CoreSessions } from "@herdbeat/environment/server";
import { z } from "zod";

import {
  terminalSchema,
  type InboxRequest,
  type InboxResolution,
  type TerminalInbox,
  type TerminalReference,
} from "../contract.ts";

const coreInboxSchema = z.object({
  terminals: z.array(
    terminalSchema.extend({
      reported: z.boolean().optional(),
      status: z.object({ state: z.string() }).nullish(),
      created_ms: z.number().int().nonnegative().optional(),
      status_ms: z.number().int().nonnegative().nullish(),
      turn: z.number().int().nonnegative().optional(),
      foreground: z.object({}).nullish(),
    }),
  ),
});

interface InboxTerminal {
  blocked: boolean;
  createdAt: number | undefined;
  current: InboxRequest | undefined;
}

export async function readInbox(
  coreSessions: CoreSessions,
  environmentId: string,
  signal?: AbortSignal,
): Promise<{
  entries: (
    | {
        request: {
          reference: {
            environmentId: string;
            coreId: string;
            address: string;
          };
          createdAt: number;
          turn: number;
          blockedAt: number;
        };
        title: string;
      }
    | {
        terminal: {
          environmentId: string;
          coreId: string;
          address: string;
        };
        title: string;
      }
  )[];
  resolve(target: InboxRequest | TerminalReference): InboxResolution;
}> {
  const entries: TerminalInbox["entries"] = [];
  const liveTerminals = new Map<string, Map<string, InboxTerminal>>();
  for (const { coreId, directory } of await coreSessions.list(signal)) {
    const rows = coreInboxSchema.parse(directory);
    const terminals = new Map<string, InboxTerminal>();
    liveTerminals.set(coreId, terminals);
    for (const terminal of rows.terminals) {
      // Kept 终端丢失原有前台进程后，等待 core 启动替代 shell。
      if (terminal.state !== "live" || !terminal.foreground) continue;
      const { address, created_ms: createdAt, status_ms: blockedAt, turn } = terminal;
      const reference = { environmentId, coreId, address };
      const blocked = terminal.reported === true && terminal.status?.state === "blocked";
      const current =
        blocked && createdAt !== undefined && turn !== undefined && blockedAt != null
          ? {
              reference,
              createdAt,
              turn,
              blockedAt,
            }
          : undefined;
      terminals.set(address, { blocked, createdAt, current });
      if (blocked) {
        const title = terminal.name || terminal.title || address;
        entries.push(current ? { request: current, title } : { terminal: reference, title });
      }
    }
  }
  entries.sort(
    (a, b) =>
      ("request" in b ? b.request.blockedAt : 0) - ("request" in a ? a.request.blockedAt : 0),
  );
  return {
    entries,
    resolve(target: InboxRequest | TerminalReference): InboxResolution {
      const request = "reference" in target ? target : undefined;
      const reference = "reference" in target ? target.reference : target;
      if (reference.environmentId !== environmentId) return { status: "terminal_unavailable" };
      const terminals = liveTerminals.get(reference.coreId);
      if (!terminals) return { status: "core_unavailable" };
      const terminal = terminals.get(reference.address);
      if (
        !terminal ||
        (request && terminal.createdAt !== undefined && terminal.createdAt !== request.createdAt)
      )
        return { status: "terminal_unavailable" };
      if (!terminal.blocked) return { status: "handled" };
      if (!request) return { status: "current", reference };
      const { current } = terminal;
      if (!current) return { status: "unverifiable" };
      return current.turn === request.turn && current.blockedAt === request.blockedAt
        ? { status: "current", reference }
        : { status: "superseded" };
    },
  };
}
