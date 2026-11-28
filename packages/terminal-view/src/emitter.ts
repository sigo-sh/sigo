// 视图事件的最小发射器：按事件名分组，订阅返回退订函数。

export type Listener<T> = (payload: T) => void;

export class Emitter<Events extends object> {
  readonly #listeners = new Map<keyof Events, Set<Listener<never>>>();

  on<K extends keyof Events>(type: K, listener: Listener<Events[K]>): () => void {
    let set = this.#listeners.get(type);
    if (!set) {
      set = new Set();
      this.#listeners.set(type, set);
    }
    const stored = listener as Listener<never>;
    set.add(stored);
    return () => {
      set.delete(stored);
    };
  }

  emit<K extends keyof Events>(type: K, payload: Events[K]): void {
    const set = this.#listeners.get(type);
    if (!set) return;
    // 先拷贝：监听者可能在回调里退订。
    for (const listener of Array.from(set)) (listener as Listener<Events[K]>)(payload);
  }

  clear(): void {
    this.#listeners.clear();
  }
}
