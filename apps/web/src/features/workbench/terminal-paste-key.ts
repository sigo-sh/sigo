import type { DesktopPlatform } from "@sigo/keymap";
import type { TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";

export function isTerminalPasteKey(event: KeyboardEvent): boolean {
  return (
    event.code === "KeyV" && event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey
  );
}

/** 机器目标用远端 core id，旧引用也可能在地址上带机器前缀。 */
export function desktopTerminalPasteRoute(
  platform: DesktopPlatform,
  localEnvironment: boolean,
  reference: TerminalReference,
  directory: TerminalDirectory | undefined,
): "terminal-key" | "system-paste" | "cross-machine" | undefined {
  if (!localEnvironment || reference.address.includes("/")) return "cross-machine";
  const core =
    directory?.environmentId === reference.environmentId
      ? directory.cores.find(({ coreId }) => coreId === reference.coreId)
      : undefined;
  if (!core) return;
  if (core.machine) return "cross-machine";
  return platform === "windows" ? "system-paste" : "terminal-key";
}
