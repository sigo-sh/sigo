import { readCoreDirectory } from "@herdbeat/hc-rpc";
import {
  terminalDirectorySchema,
  type TerminalDirectory,
} from "../contract.js";

export async function listTerminals(
  socketPath: string,
  environmentId: string,
): Promise<TerminalDirectory> {
  const { hello, directory } = await readCoreDirectory(socketPath);
  return terminalDirectorySchema.parse({
    environmentId,
    coreId: coreIdentity(hello),
    terminals:
      typeof directory === "object" && directory && "terminals" in directory
        ? directory.terminals
        : undefined,
  });
}

function coreIdentity(hello: unknown): unknown {
  if (typeof hello === "object" && hello && "core" in hello) {
    const core = hello.core;
    if (typeof core === "object" && core && "id" in core) return core.id;
  }
  return undefined;
}
