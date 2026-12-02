import type { TerminalDirectory } from "@sigo/terminals/contract";

/** 目录是否处于待同步状态（单次目录读取超时或正在校正，保留上次快照）。 */
export function isDirectoryStale(directory: TerminalDirectory | undefined): boolean {
  return directory?.freshness === "stale" || directory?.freshness === "syncing";
}

/**
 * 本机 core 是否真正失联。
 * 仅在目录查询失败（503 等）或共享会话状态为 `unreachable` / `reconnecting` 时才为 true；
 * 目录处于 `stale`/`syncing` 且会话仍 `connected` 时不判为全局失联。
 */
export function isLocalCoreLost(
  local: boolean,
  isError: boolean,
  directory: TerminalDirectory | undefined,
): boolean {
  if (!local) return false;
  const state = directory?.coreStatus?.state;
  return isError || state === "unreachable" || state === "reconnecting";
}
