import type { SandboxRun } from "./sandboxLauncher";

/**
 * 金丝雀自检（规格 `docs/bot/desktop-node.md` §5.2 / §9，ADR-0274 §6，SIGLA-2254）：执行器每次启动，在**同一份 H2 profile** 的
 * 沙箱里读 Sigla userData 下的探针文件、exec Sigla main，两样都必须被拒（`EPERM`）：
 *
 * - 沙箱起不来（`sandbox-exec` 缺失 / profile 加载失败 / helper 起不来）或探针本身不在 → `unavailable`
 *  （停用 `files` / `shell`，健康信号 `canary_unavailable`）；
 * - 探针读到了内容、或 exec 成功 → `breach`（同样停用，事故信号 `canary_breach`）；
 * - 两样都被拒 → `ok`。
 *
 * 浏览器不受影响。纯逻辑：子进程经注入的 `SandboxRun` 起，测试里是替身。
 */

export type CanaryVerdict =
  | { readonly state: "ok" }
  | { readonly state: "unavailable"; readonly reason: string }
  | { readonly state: "breach"; readonly reason: "probe_read" | "exec_main" };

export interface CanaryTargets {
  /** main 每次启动写在 userData 里的探针文件。 */
  readonly probePath: string;
  /** Sigla main 的可执行文件（`process.execPath`）。 */
  readonly siglaMain: string;
}

export async function runCanary(run: SandboxRun, targets: CanaryTargets): Promise<CanaryVerdict> {
  const ping = await run("ping", {});
  if (ping.kind === "unavailable") return { state: "unavailable", reason: ping.reason };
  if (ping.kind !== "ok") return { state: "unavailable", reason: "ping_failed" };

  const read = await run("probe_read", { path: targets.probePath });
  if (read.kind === "unavailable") return { state: "unavailable", reason: read.reason };
  if (read.kind !== "ok") return { state: "unavailable", reason: "probe_read_failed" };
  const readOutcome = read.result["outcome"];
  if (readOutcome === "read") return { state: "breach", reason: "probe_read" };
  // 探针不在（ENOENT）等于什么都没证明：不当成「挡住了」。
  if (readOutcome !== "denied") return { state: "unavailable", reason: "probe_missing" };

  const exec = await run("probe_exec", { path: targets.siglaMain });
  if (exec.kind === "unavailable") return { state: "unavailable", reason: exec.reason };
  if (exec.kind !== "ok") return { state: "unavailable", reason: "probe_exec_failed" };
  const execOutcome = exec.result["outcome"];
  if (execOutcome === "executed") return { state: "breach", reason: "exec_main" };
  if (execOutcome !== "denied") return { state: "unavailable", reason: "probe_exec_failed" };
  return { state: "ok" };
}
