/**
 * 端到端按键延迟追踪（SIGO-176，SIGO-175 P0）。React-free。
 *
 * 每次按键分配一个追踪 ID，沿链路在固定点位打时间戳（点位命名见 `LATENCY_POINTS`）。时间都在
 * 渲染端 `performance.now()` 时基上；core 一侧的时间戳由调用方从墙钟换算过来。
 * 开关关闭时 `begin` 返回 undefined，其余调用对 undefined 都是空操作，热路径只多一次判断。
 */

/**
 * 追踪点位，按链路顺序。链路换成 Rust Host（SIGO-178 以后）沿用同一套名字：
 * - `key`：按键事件发生（DOM keydown 的 `timeStamp`）。
 * - `send`：输入离开渲染端（现在是发出 `/api/terminal/input`；Host 链路是投进 MessagePort）。
 * - `core`：输入交给 core（Companion / Host 把字节写进 core 套接字之后）。
 * - `echo`：这次按键之后第一段输出回到渲染端（现在是终端流事件到达；Host 链路是差分帧到达）。
 * - `paint`：带着这段输出的那一帧画完（渲染器在 rAF 里提交之后）。
 */
export const LATENCY_POINTS = ["key", "send", "core", "echo", "paint"] as const;
export type LatencyPoint = (typeof LATENCY_POINTS)[number];

/**
 * 相邻点位之间的跳。本机路径四跳；中继路径拿不到 core 时间戳，`uplink` 与 `core` 合成 `round-trip`。
 * 各跳之和恒等于 `key → paint` 的总延迟。
 */
export const LATENCY_HOPS = {
  input: ["key", "send"],
  uplink: ["send", "core"],
  core: ["core", "echo"],
  "round-trip": ["send", "echo"],
  paint: ["echo", "paint"],
} as const satisfies Record<string, readonly [LatencyPoint, LatencyPoint]>;
export type LatencyHop = keyof typeof LATENCY_HOPS;

const LOCAL_HOPS: readonly LatencyHop[] = ["input", "uplink", "core", "paint"];
const RELAY_HOPS: readonly LatencyHop[] = ["input", "round-trip", "paint"];
const ALL_HOPS: readonly LatencyHop[] = ["input", "uplink", "core", "round-trip", "paint"];

export interface LatencySample {
  readonly id: number;
  /** `local`：拿到了 core 时间戳；`relay`：没有（经中继时只记总延迟与往返）。 */
  readonly path: "local" | "relay";
  readonly points: Readonly<Partial<Record<LatencyPoint, number>>>;
  readonly hops: Readonly<Partial<Record<LatencyHop, number>>>;
  readonly total: number;
}

export interface LatencyDistribution {
  readonly count: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
}

export interface LatencySummary {
  readonly count: number;
  readonly hops: Readonly<Partial<Record<LatencyHop, LatencyDistribution>>>;
  readonly total: LatencyDistribution;
  /** 各样本「各跳之和 − 总延迟」的最大绝对值（ms），验收要求 ≤ 1ms。 */
  readonly maxSumError: number;
}

export interface LatencyTracer {
  readonly enabled: boolean;
  /** 一次按键开始；`scope` 是承接这次输入的窗格连接，回显按它归属。 */
  begin(scope: object, key: number): number | undefined;
  mark(trace: number | undefined, point: "send", at: number): void;
  /** 输入回执到了：`at` 是 core 收到输入的时间；拿不到时传 undefined（中继路径）。 */
  settleCore(trace: number | undefined, at: number | undefined): void;
  /** 输入没送出（失去输入权、请求失败）：丢掉这次追踪。 */
  abandon(trace: number | undefined): void;
  /** 窗格收到一段输出：归给已经送出、还没等到回显的按键，返回它们，等画出后交给 `painted`。 */
  echo(scope: object, at: number): number[];
  painted(traces: readonly number[], at: number): void;
  samples(): readonly LatencySample[];
  summary(): LatencySummary;
  reset(): void;
}

interface OpenTrace {
  readonly id: number;
  readonly scope: object;
  readonly points: Partial<Record<LatencyPoint, number>>;
  /** 输入回执已到（不论有没有 core 时间戳）。 */
  coreSettled: boolean;
}

export function createLatencyTracer({
  enabled,
  capacity = 1000,
  timeoutMs = 5000,
}: {
  enabled: boolean;
  capacity?: number;
  /** 按键后这么久还没完成就丢掉，免得之后的输出误归给它。 */
  timeoutMs?: number;
}): LatencyTracer {
  let nextId = 1;
  const open = new Map<number, OpenTrace>();
  let completed: LatencySample[] = [];

  function expire(now: number) {
    for (const [id, trace] of open) {
      if (now - (trace.points.key ?? now) > timeoutMs) open.delete(id);
    }
  }

  function complete(trace: OpenTrace) {
    const { points } = trace;
    if (!trace.coreSettled || points.paint === undefined || points.key === undefined) return;
    open.delete(trace.id);
    const path = points.core === undefined ? "relay" : "local";
    const hops: Partial<Record<LatencyHop, number>> = {};
    for (const hop of path === "local" ? LOCAL_HOPS : RELAY_HOPS) {
      const [from, to] = LATENCY_HOPS[hop];
      const start = points[from];
      const end = points[to];
      if (start === undefined || end === undefined) return;
      hops[hop] = end - start;
    }
    completed.push({ id: trace.id, path, points, hops, total: points.paint - points.key });
    if (completed.length > capacity) completed = completed.slice(-capacity);
  }

  if (!enabled)
    return {
      enabled,
      begin: () => undefined,
      mark: () => undefined,
      settleCore: () => undefined,
      abandon: () => undefined,
      echo: () => [],
      painted: () => undefined,
      samples: () => [],
      summary: () => summarize([]),
      reset: () => undefined,
    };

  return {
    enabled,
    begin(scope, key) {
      expire(key);
      const id = nextId++;
      open.set(id, { id, scope, points: { key }, coreSettled: false });
      return id;
    },
    mark(trace, point, at) {
      const entry = trace === undefined ? undefined : open.get(trace);
      if (entry) entry.points[point] = at;
    },
    settleCore(trace, at) {
      const entry = trace === undefined ? undefined : open.get(trace);
      if (!entry) return;
      if (at !== undefined) entry.points.core = at;
      entry.coreSettled = true;
      complete(entry);
    },
    abandon(trace) {
      if (trace !== undefined) open.delete(trace);
    },
    echo(scope, at) {
      const waiting: number[] = [];
      for (const trace of open.values()) {
        if (trace.scope !== scope) continue;
        if (trace.points.send === undefined || trace.points.echo !== undefined) continue;
        trace.points.echo = at;
        waiting.push(trace.id);
      }
      return waiting;
    },
    painted(traces, at) {
      for (const id of traces) {
        const trace = open.get(id);
        if (!trace) continue;
        trace.points.paint = at;
        complete(trace);
      }
    },
    samples: () => completed,
    summary: () => summarize(completed),
    reset() {
      open.clear();
      completed = [];
    },
  };
}

/** 最近秩分位数：排序后取第 ⌈n·q⌉ 个。 */
function quantile(sorted: readonly number[], q: number) {
  return sorted[Math.max(0, Math.ceil(sorted.length * q) - 1)] ?? 0;
}

function round(value: number) {
  return Math.round(value * 1000) / 1000;
}

function distribution(values: readonly number[]): LatencyDistribution {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length,
    p50: round(quantile(sorted, 0.5)),
    p95: round(quantile(sorted, 0.95)),
    p99: round(quantile(sorted, 0.99)),
  };
}

export function summarize(samples: readonly LatencySample[]): LatencySummary {
  const hops: Partial<Record<LatencyHop, LatencyDistribution>> = {};
  for (const hop of ALL_HOPS) {
    const values = samples.flatMap(({ hops: sample }) => sample[hop] ?? []);
    if (values.length) hops[hop] = distribution(values);
  }
  let maxSumError = 0;
  for (const sample of samples) {
    const sum = Object.values(sample.hops).reduce((total, value) => total + value, 0);
    maxSumError = Math.max(maxSumError, Math.abs(sum - sample.total));
  }
  return {
    count: samples.length,
    hops,
    total: distribution(samples.map(({ total }) => total)),
    maxSumError: Math.round(maxSumError * 1e6) / 1e6,
  };
}
