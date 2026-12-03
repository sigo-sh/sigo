// 进程树 CPU 周期采样器（SIGO-318）：在基准测量期间按固定间隔调用 ps 采集目标进程树 CPU 占用。
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import {
  parsePsOutput,
  summarizeCpuSamples,
  sumProcessTreeCpu,
  type CpuSummary,
  type TreeCpuSnapshot,
} from "./cpu-stats.ts";

const execFileAsync = promisify(execFile);

export interface CpuSamplePoint extends TreeCpuSnapshot {
  readonly atMs: number;
}

export interface CpuMonitorReport {
  readonly rootPid: number;
  readonly intervalMs: number;
  readonly samples: readonly CpuSamplePoint[];
  readonly root: CpuSummary;
  readonly total: CpuSummary;
  readonly renderer: CpuSummary;
  readonly gpu: CpuSummary;
}

export interface CpuMonitorHandle {
  stop(): Promise<CpuMonitorReport>;
}

async function sampleOnce(rootPid: number): Promise<TreeCpuSnapshot> {
  const { stdout } = await execFileAsync("ps", ["-axo", "pid=,ppid=,pcpu=,command="], {
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
  });
  return sumProcessTreeCpu(parsePsOutput(stdout), rootPid);
}

/** 启动后台 CPU 采样，返回 stop() 句柄以获取原始采样序列与峰值/均值汇总。 */
export function startCpuMonitor(rootPid: number, intervalMs = 200): CpuMonitorHandle {
  const samples: CpuSamplePoint[] = [];
  const startAt = Date.now();
  let stopped = false;
  let inFlight: Promise<void> | undefined;

  const tick = () => {
    if (stopped || inFlight) return;
    inFlight = sampleOnce(rootPid)
      .then((snap) => {
        if (!stopped) samples.push({ ...snap, atMs: Date.now() - startAt });
      })
      .catch(() => {
        // 采样单次失败跳过，避免打断主测量流程。
      })
      .finally(() => {
        inFlight = undefined;
      });
  };

  tick();
  const timer = setInterval(tick, intervalMs);

  return {
    async stop(): Promise<CpuMonitorReport> {
      stopped = true;
      clearInterval(timer);
      if (inFlight) await inFlight;
      if (samples.length === 0) {
        const fallback = await sampleOnce(rootPid).catch(() => ({
          rootCpu: 0,
          totalCpu: 0,
          rendererCpu: 0,
          gpuCpu: 0,
          processCount: 0,
        }));
        samples.push({ ...fallback, atMs: Date.now() - startAt });
      }
      return {
        rootPid,
        intervalMs,
        samples,
        root: summarizeCpuSamples(samples.map((s) => s.rootCpu)),
        total: summarizeCpuSamples(samples.map((s) => s.totalCpu)),
        renderer: summarizeCpuSamples(samples.map((s) => s.rendererCpu)),
        gpu: summarizeCpuSamples(samples.map((s) => s.gpuCpu)),
      };
    },
  };
}
