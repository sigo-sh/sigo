// 进程与进程树 CPU 占用采样解析与统计（SIGO-318）：记录 Sigo 渲染进程 / Electron 整树与 Ghostty 的 CPU 峰值和均值。

export interface PsRow {
  readonly pid: number;
  readonly ppid: number;
  readonly cpu: number;
  readonly command: string;
}

export interface TreeCpuSnapshot {
  readonly rootCpu: number;
  readonly totalCpu: number;
  readonly rendererCpu: number;
  readonly gpuCpu: number;
  readonly processCount: number;
}

export interface CpuSummary {
  readonly n: number;
  readonly mean: number;
  readonly peak: number;
  readonly min: number;
}

/** 解析 `ps -axo pid=,ppid=,pcpu=,command=` 的输出。 */
export function parsePsOutput(raw: string): PsRow[] {
  const rows: PsRow[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = /^(\d+)\s+(\d+)\s+(\d+(?:\.\d+)?)\s+(.+)$/.exec(trimmed);
    if (!match) continue;
    const pid = Number(match[1]);
    const ppid = Number(match[2]);
    const cpu = Number(match[3]);
    const command = match[4] ?? "";
    if (!Number.isFinite(pid) || !Number.isFinite(ppid) || !Number.isFinite(cpu)) continue;
    rows.push({ pid, ppid, cpu, command });
  }
  return rows;
}

/** 按根 PID 遍历整棵子进程树，汇总总 CPU、渲染进程 CPU 与 GPU 进程 CPU。 */
export function sumProcessTreeCpu(rows: readonly PsRow[], rootPid: number): TreeCpuSnapshot {
  const byParent = new Map<number, PsRow[]>();
  const byPid = new Map<number, PsRow>();
  for (const row of rows) {
    byPid.set(row.pid, row);
    const list = byParent.get(row.ppid) ?? [];
    list.push(row);
    byParent.set(row.ppid, list);
  }
  const root = byPid.get(rootPid);
  if (!root) return { rootCpu: 0, totalCpu: 0, rendererCpu: 0, gpuCpu: 0, processCount: 0 };

  const visited = new Set<number>();
  const queue: PsRow[] = [root];
  let totalCpu = 0;
  let rendererCpu = 0;
  let gpuCpu = 0;

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || visited.has(current.pid)) continue;
    visited.add(current.pid);
    totalCpu += current.cpu;
    if (current.command.includes("--type=renderer") || current.command.includes("(Renderer)")) {
      rendererCpu += current.cpu;
    }
    if (current.command.includes("--type=gpu-process") || current.command.includes("(GPU)")) {
      gpuCpu += current.cpu;
    }
    for (const child of byParent.get(current.pid) ?? []) {
      if (!visited.has(child.pid)) queue.push(child);
    }
  }

  return {
    rootCpu: root.cpu,
    totalCpu,
    rendererCpu,
    gpuCpu,
    processCount: visited.size,
  };
}

/** 汇总 CPU 采样序列的均值、峰值与最小值。 */
export function summarizeCpuSamples(samples: readonly number[]): CpuSummary {
  if (samples.length === 0) throw new Error("没有 CPU 采样点，无法统计");
  let peak = Number.NEGATIVE_INFINITY;
  let min = Number.POSITIVE_INFINITY;
  let sum = 0;
  for (const value of samples) {
    if (value > peak) peak = value;
    if (value < min) min = value;
    sum += value;
  }
  return {
    n: samples.length,
    mean: sum / samples.length,
    peak,
    min,
  };
}
