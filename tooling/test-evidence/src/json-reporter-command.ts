import { spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";

interface CommandResult {
  status: number | null;
  signal: NodeJS.Signals | null;
  error?: Error;
}

type CommandExecutor = (
  command: string,
  args: string[],
  options: { cwd: string; stdio: "inherit" },
) => CommandResult;

export function runJsonReporterCommand(
  command: string,
  args: string[],
  cwd: string,
  outputFile: string,
  execute: CommandExecutor = spawnSync,
): number {
  rmSync(outputFile, { force: true });
  const result = execute(command, args, { cwd, stdio: "inherit" });
  if (result.error) throw result.error;
  if (!existsSync(outputFile)) {
    const exitReason = result.signal
      ? `signal ${result.signal}`
      : `exit ${result.status ?? "unknown"}`;
    throw new Error(`测试命令 ${exitReason}，且未生成 JSON reporter 输出：${outputFile}`);
  }
  return result.status ?? 1;
}
