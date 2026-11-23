// 测试读线程的唯一方式：线程只经 `sigla_thread_sync` / `sigla_thread_delta` 帧下发（ADR-0229），按 id 合并成客户端 store 的样子。

type Frame = Record<string, unknown>;

/** 是线程同步帧（sync 或 delta）。 */
export function isThreadFrame(frame: Frame): boolean {
  return frame["type"] === "sigla_thread_sync" || frame["type"] === "sigla_thread_delta";
}

/** 收到的全部线程帧合并出的当前线程（增量帧按 id 替换、新 id 追加；reset 先清空）。 */
export function mergedThread(frames: readonly Frame[]): Frame[] {
  const store = new Map<string, Frame>();
  for (const frame of frames) {
    if (!isThreadFrame(frame)) continue;
    if (frame["mode"] === "reset") store.clear();
    for (const message of frame["messages"] as Frame[]) store.set(String(message["id"]), message);
  }
  return [...store.values()];
}
