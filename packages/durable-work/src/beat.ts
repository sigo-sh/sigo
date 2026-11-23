import { errorClassOf, type AlarmStorage } from "./sql";

// 先排后干（ADR-0330 §2）：alarm 一进来先把兜底拍设好，再逐个跑 task——任一 task 抛错都不会让这条周期链断掉
// （DO alarm 抛错只有有限次平台重试，用尽就停）。最后把 alarm 拨到各 task 回报的最早下次时刻。
// 🔒 收尾不盲写：task 的 I/O 期间并发 RPC 可能已改了 alarm（新部署 / 新入队 / 盘中 watch 的 `schedule`），收尾只许往前挪，
// 不删除、不推迟并发设下的那一个（SIG-52 review #1 / #2）。

/** 自己会在干活途中改 alarm、或有并发 RPC 改 alarm 的 DO 要多一个读口。 */
export interface ReadableAlarmStorage extends AlarmStorage {
  getAlarm(): Promise<number | null>;
}

export interface BeatTask {
  /** 结构化日志里的 task 名。 */
  readonly name: string;
  /** 干活；回报自己的下次时刻（毫秒时间戳），不再需要被唤醒 → null。 */
  run(): Promise<number | null> | number | null;
}

export interface BeatFailure {
  readonly task: string;
  readonly errorClass: string;
}

export interface BeatResult {
  /** 最终拨到的时刻；null = 撤掉了 alarm。 */
  readonly nextAt: number | null;
  readonly failures: readonly BeatFailure[];
}

export interface RunAlarmOptions {
  /** 兜底间隔：先设到 `now + fallbackMs`；抛错的 task 的下次时刻也按它算。 */
  readonly fallbackMs: number;
  readonly tasks: readonly BeatTask[];
  /**
   * 跑完全部 task 后从最新状态重算下一拍。DO 所有拨 alarm 的理由都落在状态里（并发 RPC 改的是状态，alarm 只是它的投影）时给：
   * 给了 = 收尾按「各 task 回报 + 重算」拨，不看并发设下的 alarm（那是按旧状态算的，留着只会多醒一拍）；
   * 不给 = 收尾保留并发设下的更早 alarm（理由不全在状态里，如撤销中继的立即重试）。抛错按兜底算。
   */
  readonly reschedule?: () => Promise<number | null> | number | null;
  readonly now?: () => number;
}

export async function runAlarm(
  storage: ReadableAlarmStorage,
  { fallbackMs, tasks, reschedule, now = Date.now }: RunAlarmOptions,
): Promise<BeatResult> {
  const fallbackAt = now() + fallbackMs;
  await storage.setAlarm(fallbackAt);
  const failures: BeatFailure[] = [];
  let nextAt: number | null = null;
  const steps =
    reschedule === undefined ? tasks : [...tasks, { name: "reschedule", run: reschedule }];
  for (const task of steps) {
    let next: number | null;
    try {
      next = await task.run();
    } catch (error) {
      const failure = { task: task.name, errorClass: errorClassOf(error) };
      failures.push(failure);
      console.error(JSON.stringify({ event: "beat_task_failed", ...failure }));
      next = now() + fallbackMs;
    }
    if (next !== null && (nextAt === null || next < nextAt)) nextAt = next;
  }
  // 没给 reschedule：仍是兜底 = 没人动过，按 task 回报的拨；被并发改过（设了别的时刻）= 与 task 回报取较早者，不删不推迟。
  // 并发写恰好等于兜底时刻的会被当成没动过——那一刻 Workers 的时钟已过了 I/O，同毫秒撞上兜底只在冻结时钟下发生。
  // 收尾的读 + 写都是存储操作、不开 input gate，中间插不进别的 RPC。
  const current = await storage.getAlarm();
  if (
    reschedule === undefined &&
    current !== null &&
    current !== fallbackAt &&
    (nextAt === null || current < nextAt)
  ) {
    nextAt = current;
  }
  if (nextAt === null) await storage.deleteAlarm();
  else if (nextAt !== current) await storage.setAlarm(nextAt);
  return { nextAt, failures };
}

/** 数 alarm 写次数的包装：自拨 alarm 的 DO 把所有 alarm 写都经它走，{@link runSelfArmedAlarm} 据此判断这一拍里有没有重挂。 */
export interface TrackedAlarmStorage extends ReadableAlarmStorage {
  /** 经本包装发出的 `setAlarm` / `deleteAlarm` 累计次数。 */
  readonly writes: number;
}

export function trackAlarmWrites(storage: ReadableAlarmStorage): TrackedAlarmStorage {
  let writes = 0;
  return {
    get writes() {
      return writes;
    },
    setAlarm: (at) => {
      writes += 1;
      return storage.setAlarm(at);
    },
    deleteAlarm: () => {
      writes += 1;
      return storage.deleteAlarm();
    },
    getAlarm: () => storage.getAlarm(),
  };
}

export interface RunSelfArmedAlarmOptions {
  readonly name: string;
  readonly fallbackMs: number;
  /** 干活；工作里自己拨 alarm（`scheduleCheck` 之类）须经同一个 {@link TrackedAlarmStorage}，收尾以它记下的写为准。 */
  readonly run: () => Promise<void>;
  readonly now?: () => number;
}

/**
 * 「先排后干」套到工作里自己拨 alarm 的 DO 上：先设兜底，再干活；干活期间经包装写过 alarm 就保留那一个（删了 = 不再醒），
 * 没写过 = 这次没要再醒 → 撤掉，不让空闲 DO 空转；抛错 = 保留更早的那个、否则兜底，链不断。
 * 「写过没有」看显式写计数，不拿 alarm 时刻和兜底比——重挂时刻在冻结时钟下可能恰等于兜底（SIG-52 review #7）。
 */
export function runSelfArmedAlarm(
  storage: TrackedAlarmStorage,
  { name, fallbackMs, run, now = Date.now }: RunSelfArmedAlarmOptions,
): Promise<BeatResult> {
  const base = now();
  const fallbackAt = base + fallbackMs;
  return runAlarm(storage, {
    fallbackMs,
    now: () => base,
    tasks: [
      {
        name,
        run: async () => {
          let failed = false;
          const writesBefore = storage.writes;
          try {
            await run();
          } catch (error) {
            failed = true;
            console.error(
              JSON.stringify({
                event: "beat_task_failed",
                task: name,
                errorClass: errorClassOf(error),
              }),
            );
          }
          const at = storage.writes === writesBefore ? null : await storage.getAlarm();
          if (at === null) return failed ? fallbackAt : null;
          return failed ? Math.min(at, fallbackAt) : at;
        },
      },
    ],
  });
}
