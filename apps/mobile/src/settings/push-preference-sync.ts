import { getItemAsync, setItemAsync } from "expo-secure-store";
import { z } from "zod";

// 「完成 · 只在离开电脑时提醒」改过之后还没同步到的电脑（SecureStore，见存储数据字典）。
// 偏好随推送登记存在每台电脑上，改开关时离线的电脑拿不到；这里记下它们，等电脑连上再补登记一次。

export const PENDING_PREFERENCE_KEY = "sigo.push-preference-pending";

/** 按服务 origin 分组的待同步电脑 id。 */
const pendingSchema = z.record(z.string(), z.array(z.string().min(1)));
type Pending = z.infer<typeof pendingSchema>;

async function readPending(): Promise<Pending> {
  const stored = await getItemAsync(PENDING_PREFERENCE_KEY).catch(() => null);
  if (!stored) return {};
  let json: unknown;
  try {
    json = JSON.parse(stored);
  } catch {
    // 存储内容损坏：当作没有待同步的电脑，下次改开关时重写。
    return {};
  }
  const parsed = pendingSchema.safeParse(json);
  return parsed.success ? parsed.data : {};
}

async function writePending(pending: Pending): Promise<void> {
  await setItemAsync(PENDING_PREFERENCE_KEY, JSON.stringify(pending));
}

/** 同一时刻只跑一轮读改写，免得设置页与连上电脑的补登记互相覆盖。 */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

/** 记下这些电脑还没拿到当前偏好（覆盖同一服务下之前的记录）。 */
export function markPreferencePending(
  service: URL,
  environmentIds: readonly string[],
): Promise<void> {
  return serial(async () => {
    const pending = await readPending();
    await writePending({ ...pending, [service.origin]: [...new Set(environmentIds)] });
  });
}

/**
 * 为已连上、且还没拿到当前偏好的电脑补登记。`sync` 返回 false 表示系统没允许通知、没有登记：
 * 这时保留记录，等允许后电脑再连上时补。登记失败的电脑也保留，错误继续抛给调用方。
 */
export function flushPreferencePending(
  service: URL,
  connected: readonly string[],
  signal: AbortSignal,
  sync: (environmentIds: readonly string[], signal: AbortSignal) => Promise<boolean>,
): Promise<void> {
  return serial(async () => {
    const pending = await readPending();
    const waiting = pending[service.origin] ?? [];
    const due = waiting.filter((id) => connected.includes(id));
    if (due.length === 0 || signal.aborted) return;
    const synced = new Set<string>();
    try {
      for (const id of due) {
        if (!(await sync([id], signal))) return;
        synced.add(id);
      }
    } finally {
      // 读改写都在 serial 里，期间不会有新的标记：只删掉这轮补登记成功的电脑。
      if (synced.size > 0)
        await writePending({
          ...pending,
          [service.origin]: waiting.filter((id) => !synced.has(id)),
        });
    }
  });
}
