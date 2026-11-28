// 视图事件的最小发射器：按事件名分组，订阅返回退订函数。

export type Listener<T> = (payload: T) => void;

type ListenerSets<Events> = { [K in keyof Events]?: Set<Listener<Events[K]>> };

export class Emitter<Events extends object> {
  // 按事件名映射到各自类型的监听集合，存取都不需要类型断言。
  #listeners: ListenerSets<Events> = {};

  on<K extends keyof Events>(type: K, listener: Listener<Events[K]>): () => void {
    const set: Set<Listener<Events[K]>> = (this.#listeners[type] ??= new Set());
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }

  emit<K extends keyof Events>(type: K, payload: Events[K]): void {
    const set = this.#listeners[type];
    if (!set) return;
    // 先拷贝：监听者可能在回调里退订。
    for (const listener of Array.from(set)) listener(payload);
  }

  clear(): void {
    this.#listeners = {};
  }
}
